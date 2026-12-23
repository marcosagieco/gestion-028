const functions = require("firebase-functions");
const { onSchedule } = require("firebase-functions/v2/scheduler"); 
const admin = require("firebase-admin");
admin.initializeApp();

const db = admin.firestore();

const { emitirFacturaC } = require('./facturacion');
const { generarFacturaPDFBuffer } = require('./generar-factura-pdf');
const { EMISORES, cuitNum, credencialesFaltantes } = require('./emisores');
const crypto = require('crypto');
const axios = require('axios');

const STORAGE_BUCKET  = 'gestion-028.firebasestorage.app';
const SERVE_PDF_BASE  = 'https://us-central1-gestion-028.cloudfunctions.net/servePdf';

// Credenciales de ARCA (CUIT, certificado y clave de cada emisor) — viven en Secret Manager, no en
// functions/.env. Antes salían del .env de quien corría el deploy, así que publicar desde una
// máquina sin ese bloque (ej. la de otro programador trabajando en el bot) dejaba el servidor sin
// credenciales y la facturación rota, sin que nadie lo notara hasta que alguien intentaba facturar
// — pasó del 15/09 al 07/10. Con el `secrets` de acá, Firebase inyecta el valor real en
// process.env ANTES de que corra el código de esta función, sea quien sea el que haga el deploy:
// ya no depende de qué .env tenga la computadora que publica. Se atan solo a `webhook` y
// `emitirFacturaWeb`, las únicas dos funciones que de verdad llaman a ARCA (ver emitirFacturaC en
// facturacion.js) — el resto no los necesita y no hace falta dárselos.
const ARCA_SECRETS = ['AFIP_CUIT', 'AFIP_CERT', 'AFIP_KEY', 'AFIP_PTO_VTA', 'AFIP_CUIT_2', 'AFIP_CERT_2', 'AFIP_KEY_2'];

// ─── Subir PDF a Storage (solo guarda; la URL se sirve vía servePdf) ──────────
async function subirPDFStorage(pdfBuffer, filePath) {
    const bucket = admin.storage().bucket(STORAGE_BUCKET);
    const file   = bucket.file(filePath);
    await file.save(pdfBuffer, { contentType: 'application/pdf' });
}

// ─── Generar PDF + subir + guardar en colección facturas ─────────────────────
// receptorNombre queda fijo en 'Consumidor Final' a propósito (no es parte de este refactor
// multi-emisor, ambos emisores facturan siempre a Consumidor Final por ahora).
async function guardarFacturaConPDF({ emisor, ventaId, ptoVta, numero, fecha, fechaDisplay,
    cae, vencimientoCAE, vencCAEDisp, monto }) {

    const qrPayload = {
        ver: 1, fecha, cuit: cuitNum(emisor.cuit),
        ptoVta, tipoCmp: 11, nroCmp: numero, importe: monto,
        moneda: 'PES', ctz: 1, tipoDocRec: 99, nroDocRec: 0,
        tipoCodAut: 'E', codAut: parseInt(cae),
    };
    const qrUrl = 'https://www.afip.gob.ar/fe/qr/?p=' +
        Buffer.from(JSON.stringify(qrPayload)).toString('base64');

    const pdfBuffer = await generarFacturaPDFBuffer({
        emisor, ptoVta, numero, fecha, fechaDisplay,
        cae, vencCAEDisp,
        receptorNombre:  'Consumidor Final',
        tipoDoc:         99,
        nroDoc:          0,
        condIVAReceptor: 'Consumidor Final',
        items: [{ descripcion: 'Venta al contado', cantidad: 1, precioUnit: monto, subtotal: monto }],
        total: monto,
    });

    const [yy, mm]  = fecha.split('-');
    const pvStr     = String(ptoVta).padStart(5, '0');
    const nroStr    = String(numero).padStart(8, '0');
    const filePath  = `facturas/${yy}/${mm}/factura-c-${pvStr}-${nroStr}.pdf`;
    await subirPDFStorage(pdfBuffer, filePath);

    // URL permanente: servida por Cloud Function, nunca expira
    const pdfUrl = `${SERVE_PDF_BASE}?cae=${cae}`;

    const comprobanteFormateado = `${pvStr}-${nroStr}`;
    await db.collection('facturas').doc(cae).set({
        ventaId,
        emisorId:             emisor.id,
        fechaEmision:         fecha,
        tipoComprobante:      'Factura C',
        cbteTipo:             11,
        puntoVenta:           ptoVta,
        nroComprobante:       numero,
        comprobanteFormateado,
        importeTotal:         monto,
        cae,
        vencimientoCAE,
        receptorNombre:       'Consumidor Final',
        docTipo:              99,
        docNro:               0,
        qrUrl,
        pdfUrl,
        estado:               'emitida',
        createdAt:            new Date().toISOString(),
    });
    console.log(`✓ Factura guardada en Firestore: facturas/${cae}`);
}

const VERIFY_TOKEN = "028_Import_Master_2026";

// Clave del endpoint de facturación desde la web (ver exports.emitirFacturaWeb más abajo). No es
// seguridad real — este código corre en el navegador, cualquiera que abra devtools la ve — es solo
// para que la URL de la función no quede abierta a cualquier bot que la encuentre, mismo criterio
// que VERIFY_TOKEN de acá arriba. Tiene que ser IDÉNTICA a FACTURA_WEB_KEY en src/PedidosPage.jsx.
const FACTURA_WEB_KEY = "028_Pedidos_Factura_2026";

// 👇 TUS DATOS REALES DE META 👇
const META_TOKEN = "EAANhs8CZCMhUBRfllbvBZCzHH83H31sZCZC6ISpFo1ylsq3XOTEQXZCd1dIyUPXVHNjCfNDmG4Jnrnk4G7U9kBTsFdhkOs7WUiVrchrLLomAZAy4ydcSrNhlbzPTbVlMDpxZAVfKBj4uePi2xFjYuPW1hLAKcAlr98EHPkKWDS2TaFlb1TKVxmFDCvmkzNqZCmCZC1wZDZD";
const PHONE_ID = "984636221409591";

// 👇 TUS DATOS PARA GOOGLE SHEETS Y RESÚMENES 👇
const SPREADSHEET_ID = "1f5r9oYyUyB3GTI62fn1uvAJuiOUdWDLkVRm7LBhzMNc";
const ADMIN_NUMBER = "541153412358"; 

const https = require('https');

// ==========================================
// FUNCIONES PARA GOOGLE SHEETS
// ==========================================
async function getSheetsClient() {
    // Se carga recién acá: pesa unos 95 MB y arriba de todo se los comía cada función, aunque no use Sheets.
    const { google } = require("googleapis");
    const auth = new google.auth.GoogleAuth({
        keyFile: "service-account.json",
        scopes: ["https://www.googleapis.com/auth/spreadsheets"],
    });
    const client = await auth.getClient();
    return google.sheets({ version: "v4", auth: client });
}

async function registrarEnSheet(pestaña, fila) {
    try {
        const sheets = await getSheetsClient();
        await sheets.spreadsheets.values.append({
            spreadsheetId: SPREADSHEET_ID,
            range: `${pestaña}!A1`,
            valueInputOption: "USER_ENTERED",
            resource: { values: [fila] },
        });
    } catch (e) {
        console.error("❌ Error escribiendo en Sheets:", e);
    }
}

// Función nativa para enviar mensajes con LOGS
async function enviarMensajeWhatsApp(telefonoDestino, texto) {
    if (META_TOKEN === "PONE_ACA_TU_TOKEN_DE_META") {
        console.log("❌ ERROR INTERNO: El token de Meta no fue configurado.");
        return;
    }

    console.log(`Intentando enviar WhatsApp a: ${telefonoDestino}...`);

    const data = JSON.stringify({
        messaging_product: "whatsapp",
        to: telefonoDestino,
        type: "text",
        text: { body: texto }
    });

    const options = {
        hostname: 'graph.facebook.com',
        path: `/v17.0/${PHONE_ID}/messages`,
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${META_TOKEN}`,
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(data)
        }
    };

    return new Promise((resolve, reject) => {
        const req = https.request(options, (res) => {
            let responseBody = '';
            res.on('data', (chunk) => responseBody += chunk);
            res.on('end', () => {
                console.log(`Respuesta de Meta (Status ${res.statusCode}):`, responseBody);
                if (res.statusCode >= 400) {
                    console.error("❌ Error de Meta:", responseBody);
                }
                resolve(responseBody);
            });
        });

        req.on('error', (e) => {
            console.error("❌ Error enviando WhatsApp:", e);
            reject(e);
        });

        req.write(data);
        req.end();
    });
}

// Función para limpiar textos
const normalizarParaComparar = (texto) => {
    return String(texto || "")
        .trim()
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "") 
        .replace(/[^a-z0-9 ]/g, "")      
        .replace(/\s+/g, " ");          
};

// ==========================================
// PARSER NUEVO WHATSAPP (bloques humanos)
// Mantiene intacto el formato viejo VENTA|... / NEUTRO|...
// ==========================================
const limpiarNumero = (texto) => {
    return parseFloat(String(texto ?? "").replace(/[^0-9,-]+/g, "").replace(",", ".")) || 0;
};

const normalizarCampoMensaje = (key) => {
    const k = normalizarParaComparar(key).trim();
    const aliases = {
        "producto": "producto", "modelo": "producto", "marca": "producto", "prod": "producto",
        "precio": "precio", "valor": "precio", "precio unitario": "precio", "unitario": "precio",
        "sabor": "variante", "variante": "variante", "gusto": "variante",
        "cantidad": "cantidad", "cant": "cantidad", "unidades": "cantidad", "unidad": "cantidad",
        "cliente": "cliente", "nombre": "cliente", "consignatario": "cliente",
        "telefono": "telefono", "teléfono": "telefono", "tel": "telefono", "celular": "telefono", "cel": "telefono", "whatsapp": "telefono", "numero": "telefono", "número": "telefono",
        "dni": "dni", "documento": "dni", "doc": "dni", "documento nacional": "dni",
        "tipo cliente": "tipoCliente", "cliente tipo": "tipoCliente", "estado cliente": "tipoCliente", "origen cliente": "tipoCliente",
        "canal": "canal", "origen": "canal",
        "fecha": "fecha", "dia": "fecha",
        "fecha limite": "fechaLimite", "limite": "fechaLimite", "vencimiento": "fechaLimite",
        "accion": "accion", "acción": "accion", "movimiento": "accion",
        "nota": "nota", "detalle": "nota", "obs": "nota", "observacion": "nota", "observación": "nota",
        "motivo": "motivo", "vendedor": "vendedor",
        "pago": "medioPago", "medio pago": "medioPago", "medio de pago": "medioPago",
        "metodo pago": "medioPago", "metodo de pago": "medioPago", "forma pago": "medioPago",
        "envio": "envioCobro", "envío": "envioCobro", "envio total": "envioCobro", "total envio": "envioCobro",
        "cobro envio": "envioCobro", "cobro de envio": "envioCobro", "cobro envío": "envioCobro",
        "envio cliente": "envioCobro", "shipping": "envioCobro",
        "costo envio": "envioCosto", "costo de envio": "envioCosto", "costo envío": "envioCosto",
        "mi costo envio": "envioCosto", "costo ship": "envioCosto"
    };
    return aliases[k] || k;
};

const normalizarMedioPago = (v) => {
    const n = normalizarParaComparar(String(v || ''));
    if (['alias1', 'a1', 'alias 1', '1'].includes(n)) return 'alias1';
    if (['alias2', 'a2', 'alias 2', '2'].includes(n)) return 'alias2';
    if (['alias3', 'a3', 'alias 3', '3'].includes(n)) return 'alias3';
    if (['alias4', 'a4', 'alias 4', '4'].includes(n)) return 'alias4';
    if (['efe', 'efectivo', 'cash', 'efectico'].includes(n)) return 'efectivo';
    return n || null;
};

const detectarTipoMensajeNuevo = (linea) => {
    const t = normalizarParaComparar(linea).trim();
    if (["venta", "ventas", "vender"].includes(t)) return "VENTA";
    if (["mayorista", "mayoristas", "mayor", "revendedor", "revendedores", "mayoreo"].includes(t)) return "MAYORISTA";
    if (["neutro", "neutros", "neutral", "stock neutro"].includes(t)) return "NEUTRO";
    if (["consignacion", "consignación", "consignaciones", "consigna", "cons"].includes(t)) return "CONSIGNACION";
    return null;
};

const normalizarTipoCliente = (value) => {
    const raw = String(value ?? "").trim();
    if (!raw) return "Frecuente";
    const v = normalizarParaComparar(raw);
    if (["publicidad 1", "publi 1", "publicidad fijo", "publicidad fija", "fijo publicidad", "cliente publicidad", "clientes publicidad", "publicidad recurrente", "publicidad viejo", "publicidad antiguo"].includes(v)) return "Clientes - Publicidad";
    if (["publicidad", "publi", "ads", "ad", "anuncio", "anuncios", "pauta", "pago", "paid", "nuevo publicidad", "nuevo por publicidad"].includes(v)) return "Nuevo - Publicidad";
    if (["organico", "orgánico", "org", "ig", "instagram", "instagram organico", "instagram orgánico", "nuevo organico", "nuevo orgánico"].includes(v)) return "Nuevo - Organico";
    if (["si", "sí", "true", "nuevo", "yes", "1"].includes(v)) return "Nuevo - Organico";
    if (["revendedor", "revend", "rev", "distribuidor", "mayoreo", "reventa"].includes(v)) return "Revendedor";
    if (["dropdeal", "drop deal", "drop", "dd"].includes(v)) return "Dropdeal";
    return "Frecuente";
};

const parseItemCompacto = (linea) => {
    const limpia = String(linea || "")
        .replace(/[^\w\s|\/\-\+&.áéíóúñüÁÉÍÓÚÑÜ]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    if (!limpia) return null;
    const match = limpia.match(/^(.+?)(?:\s*(?:\||-|x)\s*|\s+)(\d+)\s*$/i);
    if (!match) return null;
    const variante = String(match[1] || "").trim();
    const cantidad = parseInt(match[2]) || 0;
    if (!variante || cantidad <= 0) return null;
    return { variante, cantidad };
};

const errorConProducto = (item, index, errorMsg) => {
    const producto = String(item?.producto || "Sin producto").trim();
    const modelo = String(item?.variante || "Sin modelo").trim();
    const linea = Number.isInteger(index) ? index + 1 : "?";

    return `${errorMsg}\n\nFalló en: *${producto} / ${modelo}*\nModelo: *${modelo}*\nLínea: *${linea}*`;
};

const parseMensajeNuevo = (textoOriginal) => {
    const lineas = String(textoOriginal || "").split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (!lineas.length) return null;
    if (lineas[0].includes("|")) return null;
    const tipo = detectarTipoMensajeNuevo(lineas[0]);
    if (!tipo) return null;
    const general = {};
    const items = [];
    let productoBase = "";
    let precioBase = "";
    let itemActual = null;
    const guardarItemActual = () => {
        if (!itemActual) return;
        const tieneDatos = itemActual.producto || itemActual.variante || itemActual.cantidad || itemActual.precio;
        const esSoloBase = itemActual.producto && !itemActual.variante && !itemActual.cantidad;
        if (tieneDatos && !esSoloBase) items.push(itemActual);
        itemActual = null;
    };
    for (let i = 1; i < lineas.length; i++) {
        const linea = lineas[i];
        const idx = linea.indexOf(":");
        if (idx === -1) {
            const compacto = parseItemCompacto(linea);
            if (compacto && productoBase) items.push({ producto: productoBase, variante: compacto.variante, cantidad: compacto.cantidad, precio: precioBase });
            else if (linea) general.nota = general.nota ? `${general.nota} | ${linea}` : linea;
            continue;
        }
        const key = normalizarCampoMensaje(linea.slice(0, idx).trim());
        const value = linea.slice(idx + 1).trim();
        if (key === "producto") { guardarItemActual(); productoBase = value; itemActual = { producto: value }; continue; }
        if (key === "precio") { precioBase = value; if (!itemActual) itemActual = { producto: productoBase }; itemActual.precio = value; continue; }
        if (["variante", "cantidad"].includes(key)) { if (!itemActual) itemActual = { producto: productoBase, precio: precioBase }; itemActual[key] = value; continue; }
        general[key] = value;
    }
    guardarItemActual();
    const parsedItems = items.map((item, index) => ({ producto: String(item.producto || "").trim(), variante: String(item.variante || "").trim(), cantidad: parseInt(item.cantidad) || 0, precio: limpiarNumero(item.precio), esFalla: String(item.precio ?? "").trim().toLowerCase() === "falla", esRobo: String(item.precio ?? "").trim().toLowerCase() === "robo", index: index + 1 })).filter(item => item.producto && item.variante && item.cantidad > 0);
    return { tipo, general, items: parsedItems };
};

const numeroMeta = (numeroRemitente) => {
    let numeroParaMeta = numeroRemitente;
    if (numeroParaMeta.startsWith("549") && numeroParaMeta.length === 13) numeroParaMeta = numeroParaMeta.replace(/^549/, "54");
    return numeroParaMeta;
};


// ─── Migrar TODAS las facturas emitidas → genera PDF + Firestore facturas ─────
// Idempotente: saltea las que ya existen en la colección facturas.
// POST /migrarTodasLasFacturas
exports.migrarTodasLasFacturas = functions.https.onRequest(async (req, res) => {
    if (req.method !== 'POST') return res.status(405).send('Method Not Allowed');

    // Leer todas las ventas con factura emitida
    const salesSnap = await db.collection('sales')
        .where('invoiceStatus', '==', 'emitida').get();

    if (salesSnap.empty) {
        return res.status(200).json({ ok: true, message: 'No hay ventas con factura emitida.' });
    }

    // Agrupar por CAE (puede haber múltiples sales por factura)
    const byCae = {};
    salesSnap.docs.forEach(doc => {
        const d = doc.data();
        if (!d.invoiceCAE) return;
        const cae = String(d.invoiceCAE);
        if (!byCae[cae]) {
            byCae[cae] = {
                cae,
                nroComprobante: d.invoiceNumber,
                fecha:          d.invoiceDate,   // YYYY-MM-DD
                monto:          0,
                ventaId:        doc.id,
            };
        }
        byCae[cae].monto += Number(d.totalSaleRaw) || 0;
    });

    const results = [];

    for (const [cae, data] of Object.entries(byCae)) {
        // Idempotencia: saltar si ya existe
        const existing = await db.collection('facturas').doc(cae).get();
        if (existing.exists) {
            results.push({ cae, nroComprobante: data.nroComprobante, status: 'ya_existe' });
            continue;
        }

        try {
            const fecha   = data.fecha;          // YYYY-MM-DD
            const [yy, mm, dd] = fecha.split('-');
            const fechaDisplay = `${dd}/${mm}/${yy}`;

            // ARCA da exactamente 10 días de vigencia al CAE
            const vencDate = new Date(`${fecha}T12:00:00`);
            vencDate.setDate(vencDate.getDate() + 10);
            const vencimientoCAE = vencDate.toISOString().slice(0, 10);
            const vd = vencimientoCAE.split('-');
            const vencCAEDisp = `${vd[2]}/${vd[1]}/${vd[0]}`;

            const ptoVta = 1;
            const monto  = data.monto;
            const numero = data.nroComprobante;

            const pdfBuffer = await generarFacturaPDFBuffer({
                ptoVta, numero, fecha, fechaDisplay,
                cae, vencCAEDisp,
                receptorNombre:  'Consumidor Final',
                tipoDoc:         99,
                nroDoc:          0,
                condIVAReceptor: 'Consumidor Final',
                items: [{ descripcion: 'Venta al contado', cantidad: 1, precioUnit: monto, subtotal: monto }],
                total: monto,
            });

            const pvStr    = String(ptoVta).padStart(5, '0');
            const nroStr   = String(numero).padStart(8, '0');
            const filePath = `facturas/${yy}/${mm}/factura-c-${pvStr}-${nroStr}.pdf`;
            await subirPDFStorage(pdfBuffer, filePath);
            const pdfUrl = `${SERVE_PDF_BASE}?cae=${cae}`;

            const qrPayload = {
                ver: 1, fecha, cuit: 20484597953,
                ptoVta, tipoCmp: 11, nroCmp: numero, importe: monto,
                moneda: 'PES', ctz: 1, tipoDocRec: 99, nroDocRec: 0,
                tipoCodAut: 'E', codAut: parseInt(cae),
            };
            const qrUrl = 'https://www.afip.gob.ar/fe/qr/?p=' +
                Buffer.from(JSON.stringify(qrPayload)).toString('base64');

            const comprobanteFormateado = `${pvStr}-${nroStr}`;

            await db.collection('facturas').doc(cae).set({
                ventaId:              data.ventaId,
                fechaEmision:         fecha,
                tipoComprobante:      'Factura C',
                cbteTipo:             11,
                puntoVenta:           ptoVta,
                nroComprobante:       numero,
                comprobanteFormateado,
                importeTotal:         monto,
                cae,
                vencimientoCAE,
                receptorNombre:       'Consumidor Final',
                docTipo:              99,
                docNro:               0,
                qrUrl,
                pdfUrl,
                estado:               'emitida',
                createdAt:            new Date().toISOString(),
            });

            console.log(`✓ Migrada: facturas/${cae} (Nro ${comprobanteFormateado})`);
            results.push({ cae, nroComprobante: comprobanteFormateado, monto, status: 'migrada' });

        } catch (e) {
            console.error(`❌ Error migrando CAE ${cae}:`, e.message);
            results.push({ cae, status: 'error', error: e.message });
        }
    }

    const migradas  = results.filter(r => r.status === 'migrada').length;
    const yaExisten = results.filter(r => r.status === 'ya_existe').length;
    const errores   = results.filter(r => r.status === 'error').length;

    return res.status(200).json({ ok: true, migradas, yaExisten, errores, results });
});

// ─── Migración única de factura ya emitida ────────────────────────────────────
// Llamar UNA SOLA VEZ: POST /migrarFacturaExistente
// Luego de ejecutado, este endpoint puede quedar (es idempotente y seguro).
exports.migrarFacturaExistente = functions.https.onRequest(async (req, res) => {
    const secret = req.query.secret || req.headers['x-admin-secret'];
    if (!process.env.ADMIN_SECRET || secret !== process.env.ADMIN_SECRET) {
        return res.status(403).send('Forbidden');
    }
    if (req.method !== 'POST') return res.status(405).send('Method Not Allowed');

    const CAE = '86228193709416';
    const existing = await db.collection('facturas').doc(CAE).get();
    if (existing.exists) {
        return res.status(200).json({ ok: false, message: 'Ya migrado. El documento existe en Firestore.' });
    }

    try {
        const FECHA  = '2026-06-03';
        const [yy, mm, dd] = FECHA.split('-');
        const pdfBuffer = await generarFacturaPDFBuffer({
            ptoVta:          1,
            numero:          2,
            fecha:           FECHA,
            fechaDisplay:    `${dd}/${mm}/${yy}`,
            cae:             CAE,
            vencCAEDisp:     '13/06/2026',
            receptorNombre:  'Consumidor Final',
            tipoDoc:         99,
            nroDoc:          0,
            condIVAReceptor: 'Consumidor Final',
            items: [{ descripcion: 'Venta al contado', cantidad: 1, precioUnit: 26000, subtotal: 26000 }],
            total: 26000,
        });

        const filePath = `facturas/2026/06/factura-c-00001-00000002.pdf`;
        await subirPDFStorage(pdfBuffer, filePath);
        const pdfUrl = `${SERVE_PDF_BASE}?cae=${CAE}`;

        const qrPayload = {
            ver: 1, fecha: FECHA, cuit: 20484597953,
            ptoVta: 1, tipoCmp: 11, nroCmp: 2, importe: 26000,
            moneda: 'PES', ctz: 1, tipoDocRec: 99, nroDocRec: 0,
            tipoCodAut: 'E', codAut: parseInt(CAE),
        };
        const qrUrl = 'https://www.afip.gob.ar/fe/qr/?p=' +
            Buffer.from(JSON.stringify(qrPayload)).toString('base64');

        await db.collection('facturas').doc(CAE).set({
            ventaId:              '',
            fechaEmision:         FECHA,
            tipoComprobante:      'Factura C',
            cbteTipo:             11,
            puntoVenta:           1,
            nroComprobante:       2,
            comprobanteFormateado: '00001-00000002',
            importeTotal:         26000,
            cae:                  CAE,
            vencimientoCAE:       '2026-06-13',
            receptorNombre:       'Consumidor Final',
            docTipo:              99,
            docNro:               0,
            qrUrl,
            pdfUrl,
            estado:               'emitida',
            createdAt:            new Date().toISOString(),
        });

        console.log('✓ Migración completada: facturas/' + CAE);
        return res.status(200).json({ ok: true, message: 'Migración completada.', pdfUrl });
    } catch (e) {
        console.error('❌ Error en migración:', e.message);
        return res.status(500).json({ ok: false, error: e.message });
    }
});

// ─── Servir PDF desde Storage con headers correctos ──────────────────────────
exports.servePdf = functions.https.onRequest(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    if (req.method === 'OPTIONS') return res.status(204).send('');

    const { cae, dl } = req.query;
    if (!cae) return res.status(400).send('Missing cae');

    const snap = await db.collection('facturas').doc(cae).get();
    if (!snap.exists) return res.status(404).send('Factura no encontrada');

    const { puntoVenta, nroComprobante, fechaEmision } = snap.data();
    const pvStr  = String(puntoVenta).padStart(5, '0');
    const nroStr = String(nroComprobante).padStart(8, '0');
    const [yy, mm] = (fechaEmision || '').split('-');
    const filePath = `facturas/${yy}/${mm}/factura-c-${pvStr}-${nroStr}.pdf`;

    const bucket = admin.storage().bucket(STORAGE_BUCKET);
    const file   = bucket.file(filePath);
    const [exists] = await file.exists();
    if (!exists) return res.status(404).send('Archivo PDF no encontrado en Storage');

    const filename = `factura-c-${pvStr}-${nroStr}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition',
        dl === '1'
            ? `attachment; filename="${filename}"`
            : `inline; filename="${filename}"`
    );
    file.createReadStream()
        .on('error', err => { console.error('stream error:', err); res.status(500).end(); })
        .pipe(res);
});

// ─── Parchar pdfUrl de docs existentes al formato servePdf ───────────────────
// Llamar UNA SOLA VEZ después de deployar: POST /patchPdfUrls
exports.patchPdfUrls = functions.https.onRequest(async (req, res) => {
    const secret = req.query.secret || req.headers['x-admin-secret'];
    if (!process.env.ADMIN_SECRET || secret !== process.env.ADMIN_SECRET) {
        return res.status(403).send('Forbidden');
    }
    if (req.method !== 'POST') return res.status(405).send('Method Not Allowed');
    const snap  = await db.collection('facturas').get();
    const batch = db.batch();
    snap.docs.forEach(d => {
        batch.update(d.ref, { pdfUrl: `${SERVE_PDF_BASE}?cae=${d.id}` });
    });
    await batch.commit();
    return res.status(200).json({ ok: true, updated: snap.size });
});

exports.webhook = functions.https.onRequest({ secrets: ARCA_SECRETS }, async (req, res) => {
    if (req.method === "GET") {
        if (req.query["hub.verify_token"] === VERIFY_TOKEN) {
            return res.status(200).send(req.query["hub.challenge"]);
        }
        return res.status(403).send("Error de verificación");
    }

    if (req.method === "POST") {
        try {
            const body = req.body;
            if (body.object === "whatsapp_business_account" && body.entry?.[0]?.changes?.[0]?.value?.messages?.[0]) {
                const msg = body.entry[0].changes[0].value.messages[0];
                
                const textoOriginal = msg.text.body;
                let numeroRemitente = msg.from;
                const fechaHoySheet = new Date().toLocaleString("es-AR", {timeZone: "America/Argentina/Buenos_Aires"});

                if (numeroRemitente.startsWith("54") && numeroRemitente.length === 12) {
                    numeroRemitente = numeroRemitente.replace(/^54/, "549");
                } 

                console.log(`📩 Mensaje recibido de ${numeroRemitente}: ${textoOriginal}`);

                // ── Factura pendiente ──────────────────────────────────────
                const pendingSnap = await db.collection('pending_invoice').doc(numeroRemitente).get();
                if (pendingSnap.exists) {
                    const { texto, solo } = await resolverPendingFactura(pendingSnap, textoOriginal);
                    if (texto) await enviarMensajeWhatsApp(numeroMeta(numeroRemitente), texto);
                    if (solo) return res.sendStatus(200);
                    // solo=false → respuesta no reconocida o expirada → procesar como mensaje nuevo
                }
                // ──────────────────────────────────────────────────────────

                // ── Cancelar el último pedido mandado por WhatsApp ─────────
                // "cancelado"/"cancelar" solo (nada más en el mensaje) cancela el último pedido que
                // ese número mandó por acá — el mismo estado que deja el botón "Cancelar pedido" de
                // /pedidos (no se borra el registro, pasa a Cancelado y queda en ese historial). Se
                // apoya en ultimo_pedido_whatsapp, que se actualiza cada vez que se crea un pedido más
                // abajo. Solo cancela si todavía está Pendiente o Armado — no toca uno ya Entregado,
                // Finalizado o ya Cancelado, mismo límite que tiene el botón de la web.
                const textoCancelNorm = normalizarParaComparar(textoOriginal);
                if (["cancelado", "cancelar"].includes(textoCancelNorm)) {
                    await db.collection('pending_pedido').doc(numeroRemitente).delete().catch(() => {});
                    const ultimoSnap = await db.collection('ultimo_pedido_whatsapp').doc(numeroRemitente).get();
                    const pedidoId = ultimoSnap.exists ? ultimoSnap.data().pedidoId : null;
                    const pedidoSnap = pedidoId ? await db.collection('pedidos').doc(pedidoId).get() : null;

                    if (!pedidoSnap || !pedidoSnap.exists) {
                        await enviarMensajeWhatsApp(numeroMeta(numeroRemitente), '⚠️ No tengo ningún pedido reciente tuyo para cancelar.');
                        return res.sendStatus(200);
                    }
                    const estadoActual = pedidoSnap.data().estado;
                    if (estadoActual !== 'pendiente' && estadoActual !== 'armado') {
                        const ESTADO_LABEL = { cancelado: 'ya estaba cancelado', entregado: 'ya se entregó', finalizado: 'ya se cerró como venta' };
                        await enviarMensajeWhatsApp(numeroMeta(numeroRemitente), `⚠️ Ese pedido ${ESTADO_LABEL[estadoActual] || 'no se puede cancelar'}.`);
                        return res.sendStatus(200);
                    }
                    await pedidoSnap.ref.update({
                        estado: 'cancelado',
                        motivoCancelacion: 'Cancelado por WhatsApp',
                        canceladoAt: new Date().toISOString(),
                    });
                    await db.collection('ultimo_pedido_whatsapp').doc(numeroRemitente).delete().catch(() => {});
                    await enviarMensajeWhatsApp(numeroMeta(numeroRemitente), '🗑️ Pedido cancelado.');
                    return res.sendStatus(200);
                }
                // ──────────────────────────────────────────────────────────

                // ── Pedido de reparto (moto/uber/retiro) por WhatsApp ──────
                // Soporta dos formas de mandarlo:
                //   1) Un solo mensaje: primera línea con la palabra clave (ver variantes aceptadas en
                //      PALABRAS_TIPO_ENVIO, más abajo), el resto (después de esa línea) es el pedido
                //      completo tal cual.
                //   2) Dos mensajes separados: primero solo la palabra clave (queda pendiente en
                //      Firestore), y el pedido llega en el próximo mensaje de ese mismo número.
                // En ambos casos el pedido se crea igual que si alguien lo tipeara a mano en /pedidos
                // (misma colección, mismos campos), pero con tipoEnvio ya asignado — nunca se infiere
                // del texto del pedido en sí, que acá nunca arranca con ninguna de esas palabras clave.
                const ETIQUETA_TIPO_ENVIO = { moto: 'MOTOMENSAJERÍA', uber: 'UBER', retiro: 'RETIRO', correo: 'CORREO' };

                const pendingPedidoSnap = await db.collection('pending_pedido').doc(numeroRemitente).get();
                if (pendingPedidoSnap.exists) {
                    const { tipoEnvio: tipoEnvioPendiente, createdAt: pendienteCreatedAt } = pendingPedidoSnap.data();
                    await pendingPedidoSnap.ref.delete();
                    // Si pasaron más de 10 minutos entre la palabra clave y este mensaje, se descarta
                    // la clasificación (probablemente quedó vieja/olvidada) y sigue el camino normal.
                    const pendienteVencido = Date.now() - new Date(pendienteCreatedAt).getTime() > 10 * 60 * 1000;
                    if (!pendienteVencido) {
                        const pedidoRef = await db.collection('pedidos').add({
                            mensaje: textoOriginal,
                            estado: 'pendiente',
                            tipoEnvio: tipoEnvioPendiente,
                            createdAt: new Date().toISOString(),
                        });
                        await db.collection('ultimo_pedido_whatsapp').doc(numeroRemitente).set({ pedidoId: pedidoRef.id, createdAt: new Date().toISOString() });
                        await enviarMensajeWhatsApp(numeroMeta(numeroRemitente), `✅ Pedido de *${ETIQUETA_TIPO_ENVIO[tipoEnvioPendiente] || tipoEnvioPendiente}* anotado.`);
                        return res.sendStatus(200);
                    }
                }

                const textoTrim = String(textoOriginal || "").trim();
                const lineasPedido = textoTrim.split(/\r?\n/);
                const restoTrasPrimeraLinea = lineasPedido.slice(1).join('\n').trim();
                // Variantes aceptadas por tipo — normalizarParaComparar ya saca tildes/mayúsculas, así
                // que "Retiró" y "RETIRO" quedan iguales solas; acá solo hace falta listar las palabras
                // realmente distintas (singular/plural, con o sin "moto" pegado, etc.).
                // Los de correo cargados por acá no traen los datos de Vía Cargo (DNI, localidad, CP,
                // sucursal o domicilio) — esos solo los arma el bot cuando los pide por chat. Igual
                // caen en la columna Correo de /pedidos, que reconoce tanto los que tienen esos datos
                // como los que llegan marcados con tipoEnvio "correo".
                const PALABRAS_TIPO_ENVIO = {
                    moto:   ["motomensajeria", "motomensajerias", "motomensajero", "motomensajeros", "moto mensajeria", "moto"],
                    uber:   ["uber"],
                    retiro: ["retiro", "retiros", "retira"],
                    correo: ["correo", "correos", "via cargo", "viacargo"],
                };
                const primeraLineaNorm = normalizarParaComparar(lineasPedido[0] || "");
                const tipoEnvioComando = Object.keys(PALABRAS_TIPO_ENVIO)
                    .find(tipo => PALABRAS_TIPO_ENVIO[tipo].includes(primeraLineaNorm)) || null;

                if (tipoEnvioComando) {
                    if (restoTrasPrimeraLinea) {
                        // Vino todo junto: la primera línea clasifica, el resto es el pedido.
                        const pedidoRef = await db.collection('pedidos').add({
                            mensaje: restoTrasPrimeraLinea,
                            estado: 'pendiente',
                            tipoEnvio: tipoEnvioComando,
                            createdAt: new Date().toISOString(),
                        });
                        await db.collection('ultimo_pedido_whatsapp').doc(numeroRemitente).set({ pedidoId: pedidoRef.id, createdAt: new Date().toISOString() });
                        await enviarMensajeWhatsApp(numeroMeta(numeroRemitente), `✅ Pedido de *${ETIQUETA_TIPO_ENVIO[tipoEnvioComando]}* anotado.`);
                    } else {
                        // Solo llegó la palabra clave: espera el pedido completo en el próximo mensaje.
                        await db.collection('pending_pedido').doc(numeroRemitente).set({ tipoEnvio: tipoEnvioComando, createdAt: new Date().toISOString() });
                        await enviarMensajeWhatsApp(numeroMeta(numeroRemitente), `📦 Anotado como *${ETIQUETA_TIPO_ENVIO[tipoEnvioComando]}*. Mandame el pedido completo en el próximo mensaje.`);
                    }
                    return res.sendStatus(200);
                }
                // ──────────────────────────────────────────────────────────

                const mensajeNuevo = parseMensajeNuevo(textoOriginal);
                if (mensajeNuevo) {
                    const resultadoNuevo = await procesarMensajeNuevoWhatsapp(mensajeNuevo, numeroRemitente, fechaHoySheet, textoOriginal);
                    if (resultadoNuevo && resultadoNuevo.exito === false) {
                        await enviarMensajeWhatsApp(numeroMeta(numeroRemitente), resultadoNuevo.error_msg);
                        await registrarEnSheet("Intentos", [fechaHoySheet, numeroRemitente, textoOriginal, resultadoNuevo.error_msg]);
                    } else if (resultadoNuevo && resultadoNuevo.mensaje) {
                        await enviarMensajeWhatsApp(numeroMeta(numeroRemitente), resultadoNuevo.mensaje);
                    }
                    return res.sendStatus(200);
                }

                const lineas = textoOriginal.split('\n');

                for (const linea of lineas) {
                    if (linea.trim() === "") continue;

                    const partes = linea.split("|").map(t => t.trim());

                    const tipoMovimiento = String(partes[0] || "").trim().toUpperCase();
                    const esNeutroDirecto = tipoMovimiento === "NEUTRO";
                    const esVentaNormal = tipoMovimiento === "VENTA";
                    const esVentaMarcadaComoNeutra = esVentaNormal && String(partes[1] || "").trim().toUpperCase() === "NEUTRO";
                    const esMovimientoValido = esVentaNormal || esNeutroDirecto;

                    if (partes.length >= 5 && esMovimientoValido) {
                        const esMovimientoNeutro = esNeutroDirecto || esVentaMarcadaComoNeutra;
                        console.log(`✅ Formato ${esMovimientoNeutro ? "NEUTRO" : "VENTA"} detectado. Procesando...`);

                        // Formatos soportados:
                        // VENTA|Producto|Variante|Cantidad|Precio|...
                        // VENTA|B|Producto|Variante|Cantidad|Precio|...
                        // NEUTRO|Producto|Variante|Cantidad|Precio|Motivo opcional|Nota opcional
                        // NEUTRO|B|Producto|Variante|Cantidad|Precio|Motivo opcional|Nota opcional
                        // VENTA|NEUTRO|Producto|Variante|Cantidad|Precio|Motivo opcional|Nota opcional
                        // VENTA|NEUTRO|B|Producto|Variante|Cantidad|Precio|Motivo opcional|Nota opcional

                        let vendedor = "028 Import";
                        let baseIndex = esVentaMarcadaComoNeutra ? 2 : 1;
                        let indexOffset = 0;

                        // Si después del tipo viene una sigla o nombre de vendedor, lo detecta.
                        const _detectarVendedor = (v) => {
                            const u = (v || "").toUpperCase().trim();
                            if (u === "B" || u === "BUONO") return "Buono";
                            if (u === "D" || u === "DELFINA") return "Delfina";
                            if (u === "J" || u === "JERO" || u === "JERONIMO") return "Jeronimo";
                            if (u.length <= 2) return u; // otras siglas
                            return null;
                        };
                        const _vend = _detectarVendedor(partes[baseIndex]);
                        if (_vend !== null) {
                            vendedor = _vend;
                            indexOffset = 1;
                        }

                        const productoRaw = String(partes[baseIndex + indexOffset] || "");
                        const varianteRaw = String(partes[baseIndex + 1 + indexOffset] || "");
                        const cantidad = parseInt(partes[baseIndex + 2 + indexOffset]) || 1;

                        const limpiarNum = (texto) => parseFloat(String(texto).replace(/[^0-9,-]+/g,"").replace(",", ".")) || 0;
                        const precioRaw = String(partes[baseIndex + 3 + indexOffset] || "").trim();
                        const esFalla = precioRaw.toLowerCase() === "falla";
                        const esRobo = precioRaw.toLowerCase() === "robo";
                        const precioUnitario = limpiarNum(precioRaw);

                        if (!productoRaw || !varianteRaw || !cantidad) {
                            let numFallo = numeroRemitente.startsWith("549") ? numeroRemitente.replace(/^549/, "54") : numeroRemitente;
                            await registrarEnSheet("Intentos", [fechaHoySheet, numFallo, linea, "Formato incompleto"]);
                            continue;
                        }

                        let fechaManual = "hoy";
                        let costoEnvioMio = 0;
                        let precioEnvioCliente = 0;
                        let esRevendedor = false;
                        let esNuevo = false;
                        let medioPagoViejo = null;
                        let numerosEncontrados = 0;

                        let motivoNeutro = "Stock perdido";
                        let notaNeutra = "";

                        for (let i = baseIndex + 4 + indexOffset; i < partes.length; i++) {
                            let dato = String(partes[i]).trim();
                            let datoUpper = dato.toUpperCase();

                            if (datoUpper === "") continue;

                            if (esMovimientoNeutro) {
                                // En neutro no usamos fecha ni envío: lo que viene después del precio es motivo/nota.
                                if (motivoNeutro === "Stock perdido") {
                                    motivoNeutro = dato;
                                } else {
                                    notaNeutra = notaNeutra ? `${notaNeutra} | ${dato}` : dato;
                                }
                                continue;
                            }

                            if (dato.includes("/") || dato.includes("-")) {
                                fechaManual = dato;
                            } 
                            else if (datoUpper === "SI" || datoUpper === "REV" || datoUpper === "TRUE") {
                                esRevendedor = true;
                            } 
                            else if (datoUpper === "NUEVO") {
                                esNuevo = true;
                            }
                            else if (["ALIAS1","A1"].includes(datoUpper)) {
                                medioPagoViejo = 'alias1';
                            }
                            else if (["ALIAS2","A2"].includes(datoUpper)) {
                                medioPagoViejo = 'alias2';
                            }
                            else if (["ALIAS3","A3"].includes(datoUpper)) {
                                medioPagoViejo = 'alias3';
                            }
                            else if (["ALIAS4","A4"].includes(datoUpper)) {
                                medioPagoViejo = 'alias4';
                            }
                            else if (["EFE","EFECTIVO","CASH"].includes(datoUpper)) {
                                medioPagoViejo = 'efectivo';
                            }
                            else if (/[0-9]/.test(dato)) {
                                let posibleNum = limpiarNum(dato);
                                if (!isNaN(posibleNum)) {
                                    if (numerosEncontrados === 0) {
                                        costoEnvioMio = posibleNum;
                                        numerosEncontrados++;
                                    } else {
                                        precioEnvioCliente = posibleNum;
                                    }
                                }
                            }
                        }

                        console.log(`Buscando producto: ${productoRaw} | Variante: ${varianteRaw} | Cantidad: ${cantidad} | Vendedor: ${vendedor} | Modo: ${esMovimientoNeutro ? "NEUTRO" : "VENTA"}`);

                        const resultado = esMovimientoNeutro
                            ? await procesarStockNeutro(productoRaw, varianteRaw, cantidad, precioUnitario, motivoNeutro, notaNeutra, vendedor)
                            : await procesarVenta(productoRaw, varianteRaw, cantidad, precioUnitario, fechaManual, costoEnvioMio, precioEnvioCliente, esRevendedor, esNuevo, vendedor, null, "Whatsapp", "", medioPagoViejo, esFalla, esRobo);

                        let numeroParaMeta = numeroRemitente;
                        if (numeroParaMeta.startsWith("549") && numeroParaMeta.length === 13) {
                            numeroParaMeta = numeroParaMeta.replace(/^549/, "54");
                        }

                        if (resultado && resultado.exito === false) {
                            console.log(`⚠️ Error procesando ${esMovimientoNeutro ? "stock neutro" : "venta"}. Avisando...`);
                            await enviarMensajeWhatsApp(numeroParaMeta, `${resultado.error_msg}\n\nFalló en: *${productoRaw} / ${varianteRaw}*\nModelo: *${varianteRaw}*`);
                            await registrarEnSheet("Intentos", [fechaHoySheet, numeroRemitente, linea, resultado.error_msg]);
                        } else {
                            if (esMovimientoNeutro) {
                                console.log("✅ Stock neutro anotado con éxito.");
                                await registrarEnSheet("Neutro", [fechaHoySheet, numeroRemitente, productoRaw, varianteRaw, cantidad, precioUnitario, motivoNeutro, `ÉXITO (${vendedor})`]);
                            } else {
                                console.log("✅ Venta anotada con éxito.");
                                await registrarEnSheet("Ventas", [fechaHoySheet, numeroRemitente, productoRaw, varianteRaw, cantidad, precioUnitario, `ÉXITO (${vendedor})`]);
                                if (resultado.saleId) {
                                    const monto = (resultado.totalSaleRaw || 0) + (resultado.clientShippingCharge || 0);
                                    if (resultado.medioPago === 'alias1' || resultado.medioPago === 'alias2') {
                                        await guardarPendingFactura(numeroRemitente, [resultado.saleId], monto, resultado.medioPago);
                                        await enviarMensajeWhatsApp(numeroParaMeta, `✅ Venta registrada.\n\n🧾 ¿Emito Factura C por $${monto.toLocaleString('es-AR')} a Consumidor Final?\nRespondé *sí* o *no*.`);
                                    } else {
                                        await enviarMensajeWhatsApp(numeroParaMeta, `✅ Venta registrada.`);
                                    }
                                }
                            }
                        }

                    } else {
                        console.log("❌ El mensaje no cumple el formato VENTA/NEUTRO");
                        let numFallo = numeroRemitente.startsWith("549") ? numeroRemitente.replace(/^549/, "54") : numeroRemitente;
                        await registrarEnSheet("Intentos", [fechaHoySheet, numFallo, linea, "Formato Incorrecto. Usá VENTA|... o NEUTRO|..."]);
                    }
                }
            }
        } catch (error) {
            console.error("❌ Error crítico en el bot:", error);
        }
        return res.sendStatus(200);
    }
});



// ==========================================
// FACTURACIÓN ELECTRÓNICA — ESTADO PENDIENTE
// ==========================================

async function guardarPendingFactura(numeroRemitente, saleIds, monto, emisorId) {
    await db.collection('pending_invoice').doc(numeroRemitente).set({
        saleIds,
        monto,
        emisorId,
        createdAt: new Date().toISOString(),
    });
}

// Marca atómicamente que ninguna de las saleIds tiene ya CAE / está en proceso, y las pasa a
// 'procesando' — cierra la ventana de carrera que existía con un simple chequeo de lectura (dos
// invocaciones concurrentes, ej. reintento de webhook de Meta, podían pasar el check ambas y
// llamar a ARCA dos veces). Nunca se llama a ARCA dentro de la transacción.
// 'procesando' con más de 3 minutos se considera abandonado (crash/timeout a mitad de camino) y
// se puede reclamar, para no dejar ventas bloqueadas para siempre.
async function marcarProcesandoTransaccional(saleIds) {
    const PROCESANDO_STALE_MS = 3 * 60 * 1000;
    try {
        await db.runTransaction(async (tx) => {
            const refs  = saleIds.map(id => db.collection('sales').doc(id));
            const snaps = await tx.getAll(...refs);
            for (const snap of snaps) {
                const d = snap.data();
                if (!d) continue;
                const procesandoStale = d.invoiceStatus === 'procesando' &&
                    d.procesandoDesde && (Date.now() - new Date(d.procesandoDesde).getTime()) > PROCESANDO_STALE_MS;
                if (d.invoiceCAE || d.invoiceStatus === 'emitida' ||
                    (d.invoiceStatus === 'procesando' && !procesandoStale)) {
                    const err = new Error('YA_EMITIDA_O_EN_PROCESO');
                    err.detalle = { invoiceCAE: d.invoiceCAE, facturaId: d.facturaId, invoiceNumber: d.invoiceNumber };
                    throw err;
                }
            }
            for (const snap of snaps) {
                tx.update(snap.ref, { invoiceStatus: 'procesando', procesandoDesde: new Date().toISOString() });
            }
        });
        return { ok: true };
    } catch (e) {
        if (e.message === 'YA_EMITIDA_O_EN_PROCESO') return { ok: false, detalle: e.detalle };
        throw e;
    }
}

async function resolverPendingFactura(pendingSnap, textoRespuesta) {
    const { saleIds, monto, createdAt, emisorId: emisorIdGuardado } = pendingSnap.data();

    // Compatibilidad hacia atrás: los pending_invoice creados antes de este refactor no tienen
    // emisorId (el campo no existía) — se cae a alias1, que era el único comportamiento posible.
    const emisor = EMISORES[emisorIdGuardado] || EMISORES.alias1;
    if (!EMISORES[emisorIdGuardado]) {
        console.warn(`⚠️ pending_invoice sin emisorId reconocido ("${emisorIdGuardado}") — usando alias1 por defecto. saleIds: ${saleIds.join(',')}`);
    }

    // Expiración: si tiene más de 1 hora, auto-skip sin molestar
    const edadMs = Date.now() - new Date(createdAt).getTime();
    if (edadMs > 60 * 60 * 1000) {
        await pendingSnap.ref.delete();
        for (const id of saleIds) {
            await db.collection('sales').doc(id).update({ invoiceStatus: 'sin_factura' }).catch(() => {});
        }
        return { texto: null, solo: false }; // expired → procesar como mensaje nuevo
    }

    const t = normalizarParaComparar(textoRespuesta).trim();
    const afirmativos = ['si', 'sí', 'dale', 'ok', 'yes', 'claro', 'bueno', 'va', 'emiti', 'emitila'];
    const negativos   = ['no', 'nop', 'nel', 'para nada', 'no gracias'];
    const esAf  = afirmativos.some(p => t === p || t.startsWith(p + ' '));
    const esNeg = negativos.some(p => t === p || t.startsWith(p + ' '));

    // Respuesta no reconocida → auto-skip y procesar el mensaje como nuevo comando
    if (!esAf && !esNeg) {
        await pendingSnap.ref.delete();
        for (const id of saleIds) {
            await db.collection('sales').doc(id).update({ invoiceStatus: 'sin_factura' }).catch(() => {});
        }
        return { texto: null, solo: false };
    }

    await pendingSnap.ref.delete();

    if (esNeg) {
        for (const id of saleIds) {
            await db.collection('sales').doc(id).update({ invoiceStatus: 'sin_factura' }).catch(() => {});
        }
        return { texto: '✅ Venta registrada sin factura.', solo: true };
    }

    // Afirmativo → mismo núcleo de emisión que usa el endpoint de la web (emitirYGuardarFactura).
    const resultado = await emitirYGuardarFactura({ saleIds, monto, emisorId: emisor.id });
    if (!resultado.ok) {
        if (resultado.motivo === 'ya_procesada') {
            const d = resultado.detalle || {};
            return {
                texto: `⚠️ La factura ya fue emitida o está en proceso (CAE: ${d.invoiceCAE || d.facturaId || '—'}, Nro: ${d.invoiceNumber || '—'}).`,
                solo: true,
            };
        }
        if (resultado.motivo === 'sin_credenciales') {
            return {
                texto: `⚠️ No se pudo facturar: faltan las credenciales de ARCA en el servidor (${resultado.detalle}). No es un problema de ARCA.`,
                solo: true,
            };
        }
        return {
            texto: '⚠️ ARCA no respondió. La factura quedó como *pendiente* y se reintentará.',
            solo: true,
        };
    }
    return {
        texto: `🧾 *Factura C emitida*\n• Nro: ${resultado.nroComprobante}\n• CAE: ${resultado.cae}\n• Vence: ${resultado.vencimientoCAE}`,
        solo: true,
    };
}

// ─── Núcleo de la emisión: llama a ARCA, actualiza las ventas y guarda el PDF/registro de la
// factura. Lo usan tanto el flujo de WhatsApp (resolverPendingFactura, arriba) como el endpoint
// de la web (exports.emitirFacturaWeb, más abajo) — mismo código, mismo resultado en los dos
// canales. Nunca duplica una factura: marcarProcesandoTransaccional corta la carrera si dos
// intentos concurrentes (reintento de webhook, doble click en la web) apuntan a las mismas ventas.
async function emitirYGuardarFactura({ saleIds, monto, emisorId }) {
    const emisor = EMISORES[emisorId] || EMISORES.alias1;

    // Sin credenciales no hay nada que intentar: se corta acá, antes de marcar las ventas como
    // 'procesando', para no dejarlas trabadas ni decir que el problema fue de ARCA.
    const faltan = credencialesFaltantes(emisor);
    if (faltan.length) {
        console.error(`❌ Faltan credenciales de ARCA para ${emisor.id}: ${faltan.join(', ')} (revisar functions/.env y volver a publicar las funciones)`);
        return { ok: false, motivo: 'sin_credenciales', detalle: faltan.join(', ') };
    }

    const marcado = await marcarProcesandoTransaccional(saleIds);
    if (!marcado.ok) {
        return { ok: false, motivo: 'ya_procesada', detalle: marcado.detalle || {} };
    }

    try {
        const resultadoArca   = await emitirFacturaC(monto, emisor);
        const hoy             = new Date().toISOString().slice(0, 10);
        const [yy, mm, dd]    = hoy.split('-');
        const fechaDisplay    = `${dd}/${mm}/${yy}`;
        const ptoVta          = emisor.ptoVta;
        const vencParts       = (resultadoArca.vencimientoCAE || '').split('-');
        const vencCAEDisp     = vencParts.length === 3
            ? `${vencParts[2]}/${vencParts[1]}/${vencParts[0]}` : '';

        // Actualizar sales primero: protección anti-duplicado activada
        for (const id of saleIds) {
            await db.collection('sales').doc(id).update({
                invoiceStatus:  'emitida',
                invoiceCAE:     resultadoArca.CAE,
                invoiceNumber:  resultadoArca.nroComprobante,
                invoiceDate:    hoy,
                facturaId:      resultadoArca.CAE,
                emisorId:       emisor.id,
            });
        }

        // PDF + Storage + Firestore facturas (no bloquea la respuesta al canal que llamó)
        guardarFacturaConPDF({
            emisor,
            ventaId:       saleIds[0] || '',
            ptoVta,
            numero:        resultadoArca.nroComprobante,
            fecha:         hoy,
            fechaDisplay,
            cae:           resultadoArca.CAE,
            vencimientoCAE: resultadoArca.vencimientoCAE,
            vencCAEDisp,
            monto,
        }).catch(e => console.error('❌ Error guardando PDF/factura (CAE ya emitido):', e.message));

        return { ok: true, cae: resultadoArca.CAE, nroComprobante: resultadoArca.nroComprobante, vencimientoCAE: resultadoArca.vencimientoCAE };
    } catch (e) {
        console.error('❌ Error ARCA al emitir factura:', e.message);
        for (const id of saleIds) {
            await db.collection('sales').doc(id).update({ invoiceStatus: 'pendiente' }).catch(() => {});
        }
        return { ok: false, motivo: 'arca_error', detalle: e.message };
    }
}

// ─── Endpoint HTTP que llama la web (Pedidos → Finalizar) para facturar una venta ya registrada,
// con el mismo criterio que WhatsApp: solo Alias 1 / Alias 2 tienen emisor dado de alta en ARCA.
exports.emitirFacturaWeb = functions.https.onRequest({ secrets: ARCA_SECRETS }, async (req, res) => {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Access-Control-Allow-Headers', 'Content-Type, X-Factura-Key');
    res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    if (req.method === 'OPTIONS') return res.status(204).send('');
    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Método no permitido' });
    if (req.headers['x-factura-key'] !== FACTURA_WEB_KEY) return res.status(403).json({ ok: false, error: 'No autorizado' });

    const { saleIds, monto, emisorId } = req.body || {};
    if (!Array.isArray(saleIds) || saleIds.length === 0) return res.status(400).json({ ok: false, error: 'Faltan las ventas a facturar.' });
    if (!(monto > 0)) return res.status(400).json({ ok: false, error: 'Monto inválido.' });
    if (emisorId !== 'alias1' && emisorId !== 'alias2') return res.status(400).json({ ok: false, error: 'Solo se puede facturar con Alias 1 o Alias 2.' });

    try {
        const resultado = await emitirYGuardarFactura({ saleIds, monto, emisorId });
        if (!resultado.ok) {
            if (resultado.motivo === 'ya_procesada') {
                const d = resultado.detalle || {};
                return res.status(409).json({ ok: false, error: 'La factura ya fue emitida o está en proceso.', cae: d.invoiceCAE || null, nroComprobante: d.invoiceNumber || null });
            }
            if (resultado.motivo === 'sin_credenciales') {
                return res.status(503).json({ ok: false, error: `El servidor no tiene cargadas las credenciales de ARCA (faltan: ${resultado.detalle}). No es un problema de ARCA: hay que configurarlas y volver a publicar las funciones.` });
            }
            return res.status(502).json({ ok: false, error: 'ARCA no respondió. Podés reintentar en un momento.' });
        }
        return res.status(200).json({ ok: true, cae: resultado.cae, nroComprobante: resultado.nroComprobante, vencimientoCAE: resultado.vencimientoCAE });
    } catch (e) {
        console.error('❌ Error en emitirFacturaWeb:', e);
        return res.status(500).json({ ok: false, error: 'Error interno al facturar: ' + e.message });
    }
});

// ==========================================
// PROCESADOR DEL FORMATO NUEVO
// Usa las funciones viejas cuando conviene. Solo agrega lo necesario.
// ==========================================
async function procesarMensajeNuevoWhatsapp(mensaje, numeroRemitente, fechaHoySheet, textoOriginal) {
    const { tipo, general, items } = mensaje;
    if (!items.length) return { exito: false, error_msg: "❌ No encontré productos válidos para registrar." };
    const vendedor = general.vendedor || "028 Import";
    const canal = general.canal || "Whatsapp";
    const fecha = general.fecha || "hoy";
    const tipoCliente = normalizarTipoCliente(general.tipoCliente ?? "");
    const esRevendedor = tipo === "MAYORISTA";
    const clienteMayorista = esRevendedor ? String(general.cliente || general.clientName || general.nombre || "").trim() : "";
    const ticketIdGrupo = Date.now().toString();
    let total = 0;
    let unidades = 0;
    if (tipo === "VENTA" || tipo === "MAYORISTA") {
        const medioPago = normalizarMedioPago(general.medioPago);

        // Fase 1: validar todos los items en memoria sin escribir nada
        const batchesSnap = await db.collection("batches").orderBy("createdAt", "asc").get();
        const memBatches = batchesSnap.docs
            .filter(doc => !doc.data().finalizedAt)
            .map(doc => ({ id: doc.id, items: (doc.data().items || []).map(it => ({ ...it })) }));

        for (let i = 0; i < items.length; i++) {
            const item = items[i];
            if (!item.esFalla && !item.esRobo && (!item.precio || item.precio <= 0))
                return { exito: false, error_msg: errorConProducto(item, i, `❌ Falta precio en ${item.producto} (${item.variante}).`) };
            const pBuscar = normalizarParaComparar(item.producto);
            const vBuscar = normalizarParaComparar(item.variante);
            let restante = item.cantidad;
            let encontrado = false;
            for (const mb of memBatches) {
                if (restante <= 0) break;
                for (const mi of mb.items) {
                    if (restante <= 0) break;
                    if (esParecido(pBuscar, normalizarParaComparar(mi.product)) && esParecido(vBuscar, normalizarParaComparar(mi.variant))) {
                        encontrado = true;
                        const descontar = Math.min(mi.currentStock, restante);
                        mi.currentStock -= descontar;
                        restante -= descontar;
                    }
                }
            }
            if (restante > 0) {
                const msg = encontrado
                    ? `❌ Stock insuficiente para "${item.producto} (${item.variante})". Ningún producto del mensaje fue registrado.`
                    : `❌ No encontré "${item.producto} (${item.variante})" en el stock. Ningún producto del mensaje fue registrado.`;
                return { exito: false, error_msg: errorConProducto(item, i, msg) };
            }
        }

        // Fase 2: todos válidos — ahora sí escribir
        const saleIds = [];
        for (let i = 0; i < items.length; i++) {
            const item = items[i];
            const costoEnvio = i === 0 ? limpiarNumero(general.envioCosto || 0) : 0;
            const cobroEnvio = i === 0 ? limpiarNumero(general.envioCobro || 0) : 0;
            const r = await procesarVenta(item.producto, item.variante, item.cantidad, item.precio, fecha, costoEnvio, cobroEnvio, esRevendedor, tipoCliente, vendedor, ticketIdGrupo, canal, clienteMayorista, medioPago, item.esFalla, item.esRobo);
            if (r && r.exito === false) return { ...r, error_msg: errorConProducto(item, i, r.error_msg) };
            if (r.saleId) saleIds.push(r.saleId);
            total += ((item.esFalla || item.esRobo) ? 0 : item.precio * item.cantidad) + (i === 0 ? (cobroEnvio || 0) : 0);
            unidades += item.cantidad;
            await registrarEnSheet(tipo === "MAYORISTA" ? "Mayorista" : "Ventas", [fechaHoySheet, numeroRemitente, item.producto, item.variante, item.cantidad, item.precio, `ÉXITO (${vendedor})`, tipoCliente]);
        }
        if (saleIds.length > 0 && (medioPago === 'alias1' || medioPago === 'alias2')) {
            await guardarPendingFactura(numeroRemitente, saleIds, total, medioPago);
            const montoFmt = total.toLocaleString('es-AR');
            return { exito: true, mensaje: `✅ Venta registrada.\n\n🧾 ¿Emito Factura C por $${montoFmt} a Consumidor Final?\nRespondé *sí* o *no*.` };
        }
        return { exito: true, mensaje: `✅ ${tipo === "MAYORISTA" ? "Mayorista" : "Venta"} registrada` };
    }
    if (tipo === "NEUTRO") {
        const motivo = general.motivo || general.accion || "Venta neutra";
        for (let i = 0; i < items.length; i++) {
            const item = items[i];
            if (!item.precio || item.precio <= 0) return { exito: false, error_msg: errorConProducto(item, i, `❌ Falta precio en ${item.producto} (${item.variante}).`) };
            const r = await procesarStockNeutro(item.producto, item.variante, item.cantidad, item.precio, motivo, general.nota || "", vendedor);
            if (r && r.exito === false) return { ...r, error_msg: errorConProducto(item, i, r.error_msg) };
            total += item.precio * item.cantidad;
            unidades += item.cantidad;
            await registrarEnSheet("Neutro", [fechaHoySheet, numeroRemitente, item.producto, item.variante, item.cantidad, item.precio, motivo, `ÉXITO (${vendedor})`]);
        }
        return { exito: true, mensaje: "✅ Neutro registrado" };
    }
    if (tipo === "CONSIGNACION") {
        const cliente = String(general.cliente || "").trim();
        const telefono = String(general.telefono || "").trim();
        const dni = String(general.dni || "").trim();
        if (!cliente) return { exito: false, error_msg: "❌ En consignación falta el cliente. Ej: cliente: Juan" };
        const accion = normalizarParaComparar(general.accion || "entrega");
        if (["entrega", "entregar", "dejo", "dejar"].includes(accion)) {
            const consignmentTicketId = `CONS-${Date.now()}`;
            for (let i = 0; i < items.length; i++) {
                const item = items[i];
                if (!item.precio || item.precio <= 0) return { exito: false, error_msg: errorConProducto(item, i, `❌ Falta precio acordado en ${item.producto} (${item.variante}).`) };
                const r = await procesarConsignacionEntregaItem(cliente, item, general.fechaLimite || "", general.nota || "", consignmentTicketId, tipoCliente, telefono, dni);
                if (r && r.exito === false) return { ...r, error_msg: errorConProducto(item, i, r.error_msg) };
                unidades += item.cantidad;
                total += item.precio * item.cantidad;
            }
            await registrarEnSheet("Consignacion", [fechaHoySheet, numeroRemitente, cliente, "entrega", items.length, unidades, total, "ÉXITO"]);
            return { exito: true, mensaje: "✅ Consignación registrada" };
        }
        if (["pago", "pagar", "cobro", "cobrar", "liquidacion", "liquidar", "liquidación"].includes(accion)) {
            const ticketIdPago = `CONS-PAGO-${Date.now()}`;
            for (let i = 0; i < items.length; i++) {
                const item = items[i];
                const r = await procesarConsignacionPagoItem(cliente, item, fecha, vendedor, ticketIdPago, tipoCliente);
                if (r && r.exito === false) return { ...r, error_msg: errorConProducto(item, i, r.error_msg) };
                unidades += item.cantidad;
                total += r.total || 0;
            }
            await registrarEnSheet("ConsignacionPagos", [fechaHoySheet, numeroRemitente, cliente, "pago", items.length, unidades, total, "ÉXITO"]);
            return { exito: true, mensaje: "✅ Pago registrado" };
        }
        if (["devolucion", "devolver", "devuelve", "devuelto", "devolución"].includes(accion)) {
            for (let i = 0; i < items.length; i++) {
                const item = items[i];
                const r = await procesarConsignacionDevolucionItem(cliente, item, general.nota || "");
                if (r && r.exito === false) return { ...r, error_msg: errorConProducto(item, i, r.error_msg) };
                unidades += item.cantidad;
            }
            await registrarEnSheet("ConsignacionDevoluciones", [fechaHoySheet, numeroRemitente, cliente, "devolucion", items.length, unidades, "ÉXITO"]);
            return { exito: true, mensaje: "✅ Devolución registrada" };
        }
        if (["perdido", "perdida", "perder", "perdio", "perdió"].includes(accion)) {
            for (let i = 0; i < items.length; i++) {
                const item = items[i];
                const r = await procesarConsignacionPerdidoItem(cliente, item, general.nota || "");
                if (r && r.exito === false) return { ...r, error_msg: errorConProducto(item, i, r.error_msg) };
                unidades += item.cantidad;
            }
            await registrarEnSheet("ConsignacionPerdidos", [fechaHoySheet, numeroRemitente, cliente, "perdido", items.length, unidades, "ÉXITO"]);
            return { exito: true, mensaje: "✅ Pérdida registrada" };
        }
        return { exito: false, error_msg: `❌ Acción de consignación no reconocida: ${general.accion}. Usá entrega, pago, devolucion o perdido.` };
    }
    return { exito: false, error_msg: "❌ Tipo de mensaje no reconocido." };
}

async function descontarStockParaConsignacion(userProducto, userVariante, cantidad) {
    const pBuscar = normalizarParaComparar(userProducto);
    const vBuscar = normalizarParaComparar(userVariante);
    const snapshot = await db.collection("batches").orderBy("createdAt", "asc").get();
    let productoEncontrado = false;
    let stockDisponible = 0;
    for (const docSnap of snapshot.docs) {
        const batchData = docSnap.data();
        if (batchData.finalizedAt) continue;
        const items = batchData.items || [];
        for (let i = 0; i < items.length; i++) {
            const item = items[i];
            const productMatches = esParecido(pBuscar, normalizarParaComparar(item.product));
            const variantMatches = esParecido(vBuscar, normalizarParaComparar(item.variant));
            if (productMatches && variantMatches) {
                productoEncontrado = true;
                stockDisponible = Number(item.currentStock) || 0;
                if (stockDisponible < cantidad) continue;
                items[i] = { ...item, currentStock: stockDisponible - cantidad };
                await docSnap.ref.update({ items });
                return { exito: true, batchId: docSnap.id, batchName: batchData.name || "Venta por WhatsApp", itemId: item.id, productName: item.product || userProducto, variant: item.variant || userVariante, unitCost: Number(item.costArs) || 0 };
            }
        }
    }
    if (!productoEncontrado) return { exito: false, error_msg: `⚠️ No encontré *${userProducto}* (${userVariante}) en stock.` };
    return { exito: false, error_msg: `🛑 Stock insuficiente\nProducto: *${userProducto}*\nModelo: *${userVariante || 'Único'}*\nPediste: *${cantidad}*\nDisponible: *${stockDisponible}*` };
}

async function procesarConsignacionEntregaItem(cliente, item, fechaLimite, nota, consignmentTicketId, tipoCliente, telefono = "", dni = "") {
    const stock = await descontarStockParaConsignacion(item.producto, item.variante, item.cantidad);
    if (!stock.exito) return stock;
    const now = new Date().toISOString();
    await db.collection("consignments").add({
        consignmentTicketId, createdAt: now, updatedAt: now, status: "active", clientName: cliente, clientPhone: telefono || "", clientDni: dni || "", clientType: tipoCliente || "Frecuente",
        batchId: stock.batchId, batchName: stock.batchName, itemId: stock.itemId, productName: stock.productName, variant: stock.variant,
        quantityDelivered: item.cantidad, quantityPending: item.cantidad, quantityPaid: 0, quantityReturned: 0, quantityLost: 0,
        unitCost: stock.unitCost, unitPrice: item.precio, dueDate: fechaLimite || "", note: nota || ""
    });
    return { exito: true };
}

async function buscarConsignacionesPendientes(cliente, itemPedido) {
    const snap = await db.collection("consignments").orderBy("createdAt", "asc").get();
    const clienteBuscar = normalizarParaComparar(cliente);
    const pBuscar = normalizarParaComparar(itemPedido.producto);
    const vBuscar = normalizarParaComparar(itemPedido.variante);
    let restante = itemPedido.cantidad;
    let encontro = false;
    let disponible = 0;
    const consumos = [];
    for (const docSnap of snap.docs) {
        if (restante <= 0) break;
        const entry = { id: docSnap.id, ref: docSnap.ref, ...docSnap.data() };
        const pending = Number(entry.quantityPending) || 0;
        if (pending <= 0) continue;
        const matchCliente = esParecido(clienteBuscar, normalizarParaComparar(entry.clientName)) || esParecido(normalizarParaComparar(entry.clientName), clienteBuscar);
        const matchProd = esParecido(pBuscar, normalizarParaComparar(entry.productName));
        const matchVar = esParecido(vBuscar, normalizarParaComparar(entry.variant));
        if (matchCliente && matchProd && matchVar) {
            encontro = true;
            disponible += pending;
            const take = Math.min(pending, restante);
            consumos.push({ entry, quantity: take });
            restante -= take;
        }
    }
    if (!encontro) return { exito: false, error_msg: `⚠️ No encontré consignación activa para *${cliente}* con *${itemPedido.producto}* (${itemPedido.variante}).` };
    if (restante > 0) return { exito: false, error_msg: `🛑 Consignación insuficiente. Pendiente disponible: ${disponible}, pedido: ${itemPedido.cantidad}.` };
    return { exito: true, consumos };
}

async function procesarConsignacionPagoItem(cliente, itemPedido, fechaManual, vendedor, ticketIdPago, tipoCliente) {
    const buscado = await buscarConsignacionesPendientes(cliente, itemPedido);
    if (!buscado.exito) return buscado;
    let total = 0;
    let fechaFinalVenta = new Date().toISOString();
    if (fechaManual && String(fechaManual).trim().toLowerCase() !== "hoy") {
        const partesF = String(fechaManual).split(/[\/\-]/);
        if (partesF.length >= 2) {
            const dia = parseInt(partesF[0]); const mes = parseInt(partesF[1]) - 1; const anio = partesF[2] ? parseInt(partesF[2]) : new Date().getFullYear();
            const fechaCustom = new Date(anio, mes, dia, 12, 0, 0);
            if (!isNaN(fechaCustom.getTime())) fechaFinalVenta = fechaCustom.toISOString();
        }
    }
    for (const c of buscado.consumos) {
        const entry = c.entry;
        const unitPrice = itemPedido.precio && itemPedido.precio > 0 ? itemPedido.precio : (Number(entry.unitPrice) || 0);
        const subtotal = unitPrice * c.quantity;
        total += subtotal;
        await db.collection("sales").add({
            ticketId: ticketIdPago, createdAt: new Date().toISOString(), date: fechaFinalVenta,
            batchId: entry.batchId, batchName: entry.batchName, itemId: entry.itemId, productName: entry.productName, variant: entry.variant,
            quantity: c.quantity, unitPrice, totalSaleRaw: subtotal, costArsAtSale: Number(entry.unitCost) || 0, shippingCostArs: 0,
            source: "Consignación", consignmentId: entry.id, consignmentClient: cliente, isReseller: true, isNewClient: tipoCliente || "Frecuente", seller: vendedor || "028 Import"
        });
        const pending = Math.max(0, (Number(entry.quantityPending) || 0) - c.quantity);
        await entry.ref.update({ quantityPending: pending, quantityPaid: (Number(entry.quantityPaid) || 0) + c.quantity, status: pending <= 0 ? "closed" : "active", updatedAt: new Date().toISOString(), lastPaidAt: new Date().toISOString() });
    }
    return { exito: true, total };
}

async function procesarConsignacionDevolucionItem(cliente, itemPedido, nota) {
    const buscado = await buscarConsignacionesPendientes(cliente, itemPedido);
    if (!buscado.exito) return buscado;
    const returnsByBatch = {};
    for (const c of buscado.consumos) {
        const entry = c.entry;
        const pending = Math.max(0, (Number(entry.quantityPending) || 0) - c.quantity);
        await entry.ref.update({ quantityPending: pending, quantityReturned: (Number(entry.quantityReturned) || 0) + c.quantity, status: pending <= 0 ? "closed" : "active", updatedAt: new Date().toISOString(), returnNote: nota || "" });
        if (entry.batchId && entry.itemId) {
            if (!returnsByBatch[entry.batchId]) returnsByBatch[entry.batchId] = {};
            returnsByBatch[entry.batchId][entry.itemId] = (returnsByBatch[entry.batchId][entry.itemId] || 0) + c.quantity;
        }
    }
    for (const batchId of Object.keys(returnsByBatch)) {
        const batchDoc = await db.collection("batches").doc(batchId).get();
        if (!batchDoc.exists) continue;
        const batchData = batchDoc.data();
        const returns = returnsByBatch[batchId];
        const newItems = (batchData.items || []).map(item => ({ ...item, currentStock: (Number(item.currentStock) || 0) + (Number(returns[item.id]) || 0) }));
        await batchDoc.ref.update({ items: newItems, finalizedAt: admin.firestore.FieldValue.delete() });
    }
    return { exito: true };
}

async function procesarConsignacionPerdidoItem(cliente, itemPedido, nota) {
    const buscado = await buscarConsignacionesPendientes(cliente, itemPedido);
    if (!buscado.exito) return buscado;
    for (const c of buscado.consumos) {
        const entry = c.entry;
        const pending = Math.max(0, (Number(entry.quantityPending) || 0) - c.quantity);
        await entry.ref.update({ quantityPending: pending, quantityLost: (Number(entry.quantityLost) || 0) + c.quantity, status: pending <= 0 ? "closed" : "active", updatedAt: new Date().toISOString(), lostNote: nota || "" });
    }
    return { exito: true };
}

// ==========================================
// RESÚMENES AUTOMÁTICOS
// ==========================================

exports.resumenDiario = onSchedule({
    schedule: "50 23 * * *",
    timeZone: "America/Argentina/Buenos_Aires"
}, async (event) => {
    const ahoraAR = new Date(new Date().toLocaleString("en-US", {timeZone: "America/Argentina/Buenos_Aires"}));
    const inicioHoyAR = new Date(ahoraAR);
    inicioHoyAR.setHours(0,0,0,0);

    const ventasSnapshot = await db.collection("sales")
        .where("createdAt", ">=", inicioHoyAR.toISOString())
        .get();

    let totalPlata = 0;
    let resumenText = `📊 *RESUMEN DIARIO (${inicioHoyAR.toLocaleDateString('es-AR')})*\n\n`;

    if (ventasSnapshot.empty) {
        resumenText += "No hubo ventas registradas hoy.";
    } else {
        ventasSnapshot.forEach(doc => {
            const v = doc.data();
            
            // Lógica para que en el WhatsApp no te ponga [028 Import] a cada rato, pero sí ponga [Buono]
            let nomVend = v.seller || "028 Import";
            if (nomVend.toUpperCase() === "B") nomVend = "Buono"; // Por si quedó alguno viejo
            if (nomVend.toUpperCase() === "D") nomVend = "Delfina"; // Por si quedó alguno viejo
            if (nomVend.toUpperCase() === "J") nomVend = "Jeronimo"; // Por si quedó alguno viejo
            const etiquetaVendedor = (nomVend !== "028 Import" && nomVend.toLowerCase() !== "marcos") ? `[${nomVend}] ` : "";
            
            resumenText += `• ${etiquetaVendedor}${v.quantity}x ${v.productName} (${v.variant}) - $${v.totalSaleRaw}\n`;
            totalPlata += (v.totalSaleRaw || 0);
        });
        resumenText += `\n💰 *TOTAL DEL DÍA: $${totalPlata}*`;
    }

    let numeroParaMeta = ADMIN_NUMBER;
    if (numeroParaMeta.startsWith("549") && numeroParaMeta.length === 13) {
        numeroParaMeta = numeroParaMeta.replace(/^549/, "54");
    }
    await enviarMensajeWhatsApp(numeroParaMeta, resumenText);
});

exports.resumenSemanal = onSchedule({
    schedule: "59 23 * * 0",
    timeZone: "America/Argentina/Buenos_Aires"
}, async (event) => {
    const ahoraAR = new Date(new Date().toLocaleString("en-US", {timeZone: "America/Argentina/Buenos_Aires"}));
    const haceSieteDias = new Date(ahoraAR);
    haceSieteDias.setDate(haceSieteDias.getDate() - 7);
    haceSieteDias.setHours(0,0,0,0);
    
    const ventasSnapshot = await db.collection("sales")
        .where("createdAt", ">=", haceSieteDias.toISOString())
        .get();

    let totalSemana = 0;
    let cantidadVentas = 0;

    ventasSnapshot.forEach(doc => {
        totalSemana += (doc.data().totalSaleRaw || 0);
        cantidadVentas++;
    });

    const msg = `📅 *RESUMEN SEMANAL (Cierre Domingo)*\n\n` +
                `✅ Ventas procesadas: *${cantidadVentas}*\n` +
                `💰 Total acumulado: *$${totalSemana}*\n\n` +
                `¡Buen comienzo de semana para el equipo de 028! 🚀`;
    
    let numeroParaMeta = ADMIN_NUMBER;
    if (numeroParaMeta.startsWith("549") && numeroParaMeta.length === 13) {
        numeroParaMeta = numeroParaMeta.replace(/^549/, "54");
    }
    await enviarMensajeWhatsApp(numeroParaMeta, msg);
});

// ==========================================
// COTIZACIONES DEL DÓLAR (DolarApi.com)
// ==========================================
// Corre cada 5 minutos, consulta https://dolarapi.com/v1/dolares (sin API key) y guarda el
// resultado en cotizaciones/actual. Solo escribe en Firestore si compra/venta de alguna casa
// cambió respecto a lo que ya había guardado — evita escrituras al pedo si la cotización no se
// movió entre una corrida y la siguiente. Cada cambio real también se apila en
// cotizaciones_historico para tener un histórico. Si la API falla o responde algo inválido, no se
// toca Firestore: el front se queda mostrando el último valor bueno tal cual estaba.
const COTIZACIONES_CASAS = ['oficial', 'blue', 'bolsa', 'contadoconliqui', 'tarjeta', 'mayorista', 'cripto'];

exports.actualizarCotizacionesDolar = onSchedule({
    schedule: "every 5 minutes",
    timeZone: "America/Argentina/Buenos_Aires",
}, async (event) => {
    let data;
    try {
        const resp = await axios.get('https://dolarapi.com/v1/dolares', { timeout: 8000 });
        data = resp.data;
        if (!Array.isArray(data) || data.length === 0) throw new Error('Respuesta vacía o con formato inesperado');
    } catch (err) {
        console.error('⚠️ DolarApi no respondió bien, se mantiene la última cotización guardada:', err.message);
        return;
    }

    // Se queda solo con los campos que nos interesan, indexados por casa (oficial/blue/cripto/etc.).
    const cotizaciones = {};
    data.forEach(item => {
        if (!item || !item.casa) return;
        cotizaciones[item.casa] = {
            casa: item.casa,
            nombre: item.nombre,
            moneda: item.moneda,
            compra: item.compra,
            venta: item.venta,
            fechaActualizacion: item.fechaActualizacion,
        };
    });

    const docRef = db.collection('cotizaciones').doc('actual');
    const prevSnap = await docRef.get();
    const prev = prevSnap.exists ? prevSnap.data() : null;

    // "Cambió" se mide por compra/venta, no por fechaActualizacion de la API — así, si DolarApi
    // toca ese timestamp sin que el número en sí se mueva, no lo tomamos como un cambio real.
    const changed = !prev || COTIZACIONES_CASAS.some(casa => {
        const a = prev.cotizaciones?.[casa];
        const b = cotizaciones[casa];
        if (!a || !b) return !!a !== !!b;
        return a.compra !== b.compra || a.venta !== b.venta;
    });

    if (!changed) {
        console.log('Cotizaciones sin cambios respecto a la última vez, no se escribe en Firestore.');
        return;
    }

    const updatedAt = new Date().toISOString();
    await docRef.set({ cotizaciones, updatedAt });
    await db.collection('cotizaciones_historico').add({ cotizaciones, updatedAt });
    console.log('✓ Cotizaciones del dólar actualizadas:', updatedAt);
});

// ==========================================
// FUNCIÓN PROCESAR STOCK NEUTRO
// ==========================================
async function procesarStockNeutro(userProducto, userVariante, cantARestar, precioUnitario, motivoNeutro, notaNeutra, vendedor) {
    if (isNaN(cantARestar) || cantARestar <= 0) return { exito: false, error_msg: "❌ La cantidad ingresada no es válida." };

    const pBuscar = normalizarParaComparar(userProducto);
    const vBuscar = normalizarParaComparar(userVariante);

    const batchesRef = db.collection("batches");
    const snapshot = await batchesRef.orderBy("createdAt", "asc").get();

    let restante = cantARestar;
    let itemsActualizados = false;

    let productoEncontrado = false;
    let stockInsuficiente = false;
    let stockMascercanoDisponible = 0;

    let batchNameOficial = "Stock neutro por WhatsApp";
    let batchIdOficial = null;
    let itemIdOficial = null;
    let nombreOficial = userProducto;
    let varianteOficial = userVariante;
    let costoUnitarioOficial = 0;

    for (const doc of snapshot.docs) {
        if (restante <= 0) break;
        const batchData = doc.data();

        if (batchData.finalizedAt) continue;

        let items = batchData.items || [];
        let batchModificado = false;

        for (let i = 0; i < items.length; i++) {
            if (restante <= 0) break;
            let item = items[i];

            const dbProd = normalizarParaComparar(item.product);
            const dbVar = normalizarParaComparar(item.variant);

            const productMatches = esParecido(pBuscar, dbProd);
            const variantMatches = esParecido(vBuscar, dbVar);

            if (productMatches && variantMatches) {
                productoEncontrado = true;
                stockMascercanoDisponible = item.currentStock;

                if (item.currentStock >= restante) {
                    let cantidadADescontar = Math.min(item.currentStock, restante);

                    item.currentStock -= cantidadADescontar;
                    restante -= cantidadADescontar;

                    batchModificado = true;
                    itemsActualizados = true;

                    batchNameOficial = batchData.name || "Stock neutro por WhatsApp";
                    batchIdOficial = doc.id;
                    itemIdOficial = item.id;
                    nombreOficial = item.product || userProducto;
                    varianteOficial = item.variant || userVariante;
                    costoUnitarioOficial = item.costArs || 0;
                } else {
                    stockInsuficiente = true;
                }
            }
        }

        if (batchModificado) await doc.ref.update({ items: items });
    }

    if (itemsActualizados) {
        const fechaCreacionReal = new Date().toISOString();
        const totalVentaCalculado = (precioUnitario || 0) * cantARestar;
        const totalCostoCalculado = (costoUnitarioOficial || 0) * cantARestar;
        const gananciaCalculada = totalVentaCalculado - totalCostoCalculado;

        await db.collection("neutral_stock").add({
            createdAt: fechaCreacionReal,
            accountingType: "neutral",
            reason: motivoNeutro || "Stock perdido",
            note: notaNeutra || "",
            batchId: batchIdOficial,
            batchName: batchNameOficial,
            itemId: itemIdOficial,
            productName: nombreOficial,
            variant: varianteOficial,
            quantity: cantARestar,
            unitPrice: precioUnitario || 0,
            costArsAtEntry: costoUnitarioOficial,
            totalSaleRaw: totalVentaCalculado,
            totalCostRaw: totalCostoCalculado,
            grossProfitRaw: gananciaCalculada,
            source: "Whatsapp",
            seller: vendedor || "028 Import"
        });

        return { exito: true };
    } 
    else {
        if (!productoEncontrado) {
            return { exito: false, error_msg: `⚠️ *Error de Inventario NEUTRO:*\nEl producto *"${userProducto}"* (Variante: ${userVariante || 'Única'}) no existe o está mal escrito.` };
        } else if (stockInsuficiente) {
            return { exito: false, error_msg: `🛑 *Stock insuficiente NEUTRO:*\nProducto: *${userProducto}*\nModelo: *${userVariante || 'Único'}*\nPediste: *${cantARestar}*\nDisponible: *${stockMascercanoDisponible}*` };
        } else {
            return { exito: false, error_msg: `⚠️ *Error desconocido* al procesar el stock neutro.` };
        }
    }
}


// ==========================================
// FUNCIÓN PROCESAR VENTA
// ==========================================
async function procesarVenta(userProducto, userVariante, cantARestar, precioUnitario, fechaManual, costoEnvioMio, precioEnvioCliente, esRevendedor, esNuevo, vendedor, ticketIdManual = null, source = "Whatsapp", clienteMayorista = "", medioPago = null, esFalla = false, esRobo = false) {
    if (isNaN(cantARestar) || cantARestar <= 0) return { exito: false, error_msg: "❌ La cantidad ingresada no es válida." };

    const pBuscar = normalizarParaComparar(userProducto);
    const vBuscar = normalizarParaComparar(userVariante);

    let fechaFinalVenta = new Date().toISOString();
    if (fechaManual && String(fechaManual).trim().toLowerCase() !== "hoy") {
        const partesF = String(fechaManual).split(/[\/\-]/); 
        if (partesF.length >= 2) {
            const dia = parseInt(partesF[0]);
            const mes = parseInt(partesF[1]) - 1;
            const anio = partesF[2] ? parseInt(partesF[2]) : new Date().getFullYear();
            const fechaCustom = new Date(anio, mes, dia, 12, 0, 0); 
            if (!isNaN(fechaCustom.getTime())) fechaFinalVenta = fechaCustom.toISOString();
        }
    }

    // ── FASE 1: BUSCAR (sin tocar nada) ──────────────────────────────────────────────────────
    // Recorre todos los lotes con la comparación difusa de siempre para averiguar en qué lote y en
    // qué ítem está el producto que pidieron. Acá SOLO se lee: no se descuenta stock ni se escribe
    // nada. Va afuera de la transacción a propósito, porque una transacción de Firestore no puede
    // hacer consultas — solo leer documentos por referencia, y todavía no sabemos cuál es.
    const batchesRef = db.collection("batches");
    const snapshot = await batchesRef.orderBy("createdAt", "asc").get();

    let productoEncontrado = false;
    let stockInsuficiente = false;
    let stockMascercanoDisponible = 0;
    let objetivo = null; // { batchId, itemId } del ítem que va a cubrir la venta entera

    for (const doc of snapshot.docs) {
        if (objetivo) break;
        const batchData = doc.data();
        if (batchData.finalizedAt) continue;

        for (const item of (batchData.items || [])) {
            const dbProd = normalizarParaComparar(item.product);
            const dbVar = normalizarParaComparar(item.variant);

            if (esParecido(pBuscar, dbProd) && esParecido(vBuscar, dbVar)) {
                productoEncontrado = true;
                stockMascercanoDisponible = item.currentStock;

                // Igual que siempre: la venta sale entera de un solo ítem, nunca se parte entre
                // varios. Si este no alcanza, se sigue buscando otro que sí.
                if ((item.currentStock || 0) >= cantARestar) {
                    objetivo = { batchId: doc.id, itemId: item.id };
                    break;
                }
                stockInsuficiente = true;
            }
        }
    }

    if (objetivo) {
        // ── FASE 2: DESCONTAR Y REGISTRAR (todo junto) ───────────────────────────────────────
        // El lote se vuelve a leer acá adentro, fresco: entre la búsqueda de arriba y este momento
        // pudo entrar otra venta (desde la web, desde /pedidos o desde otro mensaje) y llevarse esas
        // unidades. La transacción lo detecta y, si ya no alcanza, no deja pasar la venta.
        // Antes esto se hacía en escrituras sueltas: el lote se escribía entero desde una copia en
        // memoria, así que dos ventas simultáneas del mismo lote se pisaban el stock, y si algo
        // fallaba entre el descuento y el alta de la venta quedaban descoordinados.
        const totalVentaCalculado = (esFalla || esRobo) ? 0 : precioUnitario * cantARestar;
        const shippingProfitCalculado = (precioEnvioCliente && costoEnvioMio) ? (precioEnvioCliente - costoEnvioMio) : 0;
        const ticketIdGenerado = ticketIdManual || Date.now().toString();
        const fechaCreacionReal = new Date().toISOString();
        // A qué billetera suma cada alias: se edita en Gastos y se guarda en settings/billeteras
        // (lo mismo que usa la web, ver src/billeteras.js). Desde el 15/12/2026 el Alias 3 va a
        // Cuenta Recaudadora y el Alias 4 a MERCADO_PAGO (que en gestión se llama «LB Finanzas»).
        let aliasWalletMap = { alias1: 'GALICIA', alias2: 'GALICIA_GIECO', alias3: 'CUENTA_RECAUDADORA', alias4: 'MERCADO_PAGO' };
        try {
            const cfg = (await db.collection('settings').doc('billeteras').get()).data();
            if (cfg && cfg.aliasDe) aliasWalletMap = { ...aliasWalletMap, ...cfg.aliasDe };
        } catch (e) { console.error('No se pudo leer settings/billeteras, uso el mapeo por defecto:', e.message); }
        aliasWalletMap.efectivo = 'EFECTIVO';

        let resultadoTx;
        try {
            resultadoTx = await db.runTransaction(async (t) => {
                const batchRef = db.collection('batches').doc(objetivo.batchId);
                const snap = await t.get(batchRef);
                if (!snap.exists) {
                    const err = new Error('lote_borrado');
                    err.msgUsuario = `⚠️ *Error de Inventario:*\nEl lote del producto *"${userProducto}"* ya no existe.`;
                    throw err;
                }

                const items = (snap.data().items || []).map(x => ({ ...x }));
                const item = items.find(x => x.id === objetivo.itemId);
                if (!item) {
                    const err = new Error('item_borrado');
                    err.msgUsuario = `⚠️ *Error de Inventario:*\nEl producto *"${userProducto}"* ya no está en su lote.`;
                    throw err;
                }
                if ((item.currentStock || 0) < cantARestar) {
                    const err = new Error('sin_stock');
                    err.msgUsuario = `🛑 *Stock insuficiente:*\nProducto: *${item.product}*\nModelo: *${item.variant || 'Único'}*\nPediste: *${cantARestar}*\nDisponible: *${item.currentStock || 0}*`;
                    throw err;
                }

                const costoUnitarioOficial = item.costArs || 0;
                const failedValueCalculado = esFalla ? costoUnitarioOficial * cantARestar : 0;
                const stolenValueCalculado = esRobo ? costoUnitarioOficial * cantARestar : 0;

                item.currentStock = (item.currentStock || 0) - cantARestar;
                t.update(batchRef, { items });

                const saleRef = db.collection('sales').doc();
                t.set(saleRef, {
                    batchId: objetivo.batchId,
                    batchName: snap.data().name || "Venta por WhatsApp",
                    costArsAtSale: costoUnitarioOficial,
                    createdAt: fechaCreacionReal,
                    date: fechaFinalVenta,
                    isReseller: esRevendedor,
                    isNewClient: esNuevo,
                    itemId: item.id,
                    productName: item.product || userProducto,
                    quantity: cantARestar,
                    shippingCostArs: costoEnvioMio,
                    clientShippingCharge: precioEnvioCliente,
                    shippingProfit: shippingProfitCalculado,
                    medioPago: medioPago || null,
                    source: source || "Whatsapp",
                    operationType: esRevendedor ? "MAYORISTA" : "VENTA",
                    clientName: esRevendedor ? (clienteMayorista || "") : "",
                    ticketId: ticketIdGenerado,
                    totalSaleRaw: totalVentaCalculado,
                    unitPrice: (esFalla || esRobo) ? 0 : precioUnitario,
                    isFalla: !!esFalla,
                    failedValue: failedValueCalculado,
                    isRobo: !!esRobo,
                    stolenValue: stolenValueCalculado,
                    variant: item.variant || userVariante,
                    seller: vendedor
                });

                // La plata entra en la MISMA transacción que la venta y el stock, así no puede
                // quedar una venta registrada sin acreditar (ni al revés). Con increment() el
                // servidor suma sobre el saldo real y toca solo esa cuenta: si la web o /pedidos
                // escriben otra billetera al mismo tiempo, ninguna de las dos se pisa.
                // Cuánto entra: Cuenta Recaudadora (alias4) recibe la venta más el envío cobrado
                // completo; efectivo recibe SOLO el producto (cuando una venta en efectivo lleva
                // envío, esa plata va entera a la motomensajería); el resto de los alias reciben la
                // venta más la ganancia neta del envío.
                const wName = medioPago ? aliasWalletMap[medioPago] : null;
                if (wName) {
                    const wAmount = medioPago === 'efectivo'
                        ? totalVentaCalculado
                        : totalVentaCalculado + (medioPago === 'alias4' ? (precioEnvioCliente || 0) : Math.max(0, shippingProfitCalculado));
                    if (wAmount) {
                        t.set(
                            db.collection('settings').doc('wallets'),
                            { [wName]: admin.firestore.FieldValue.increment(wAmount) },
                            { merge: true }
                        );
                    }
                }

                return { saleId: saleRef.id };
            });
        } catch (e) {
            if (e.msgUsuario) return { exito: false, error_msg: e.msgUsuario };
            throw e;
        }

        return { exito: true, saleId: resultadoTx.saleId, totalSaleRaw: totalVentaCalculado, clientShippingCharge: precioEnvioCliente, medioPago: medioPago || null };
    }

    // No se encontró ningún ítem que pudiera cubrir la venta entera: se avisa por qué.
    if (!productoEncontrado) {
        return { exito: false, error_msg: `⚠️ *Error de Inventario:*\nEl producto *"${userProducto}"* (Variante: ${userVariante || 'Única'}) no existe o está mal escrito.` };
    } else if (stockInsuficiente) {
        return { exito: false, error_msg: `🛑 *Stock insuficiente:*\nProducto: *${userProducto}*\nModelo: *${userVariante || 'Único'}*\nPediste: *${cantARestar}*\nDisponible: *${stockMascercanoDisponible}*` };
    } else {
        return { exito: false, error_msg: `⚠️ *Error desconocido* al procesar la venta.` };
    }
}

// ==========================================
// (Acá vivía exports.sincronizarBilleteras, un endpoint POST de migración pensado para llamarse
// una sola vez cuando se armó el sistema. Se sacó a propósito, por tres motivos:
//   1) mandaba Alias 3 a LEMON cuando en todo el resto del sistema va a MERCADO_PAGO, e ignoraba
//      por completo Alias 2, Alias 4 y efectivo;
//   2) escribía el documento de billeteras con .set() SIN merge, así que borraba de una todas las
//      cuentas que no fueran Galicia y Lemon (Efectivo, Mercado Pago, Galicia Gieco, Cuenta
//      Recaudadora, Ahorros, USD, USDT);
//   3) era una URL pública sin ninguna clave: bastaba un POST para pisar todos los saldos, sin
//      guardar el saldo anterior en ningún lado y sin forma de deshacerlo.
// Ya no hace falta: las ventas acreditan la billetera solas por los cuatro caminos por los que
// entran (Ventas, /pedidos, este chatbot y el asistente de IA), así que el saldo se mantiene al
// día sin recalcular nada. Si hay que corregir un saldo puntual, se edita la billetera desde la
// pestaña Gastos, que sí deja registrado un movimiento de "ajuste" con el valor anterior.)
// ==========================================

// ==========================================
// FÓRMULAS MATEMÁTICAS INTACTAS
// ==========================================

function distanciaLevenshtein(a, b) {
    const matriz = [];
    for (let i = 0; i <= b.length; i++) { matriz[i] = [i]; }
    for (let j = 0; j <= a.length; j++) { matriz[0][j] = j; }
    for (let i = 1; i <= b.length; i++) {
        for (let j = 1; j <= a.length; j++) {
            if (b.charAt(i - 1) === a.charAt(j - 1)) {
                matriz[i][j] = matriz[i - 1][j - 1];
            } else {
                matriz[i][j] = Math.min(
                    matriz[i - 1][j - 1] + 1, 
                    Math.min(matriz[i][j - 1] + 1, matriz[i - 1][j] + 1)
                );
            }
        }
    }
    return matriz[b.length][a.length];
}

function calcularSimilitud(str1, str2) {
    let masLarga = str1.length > str2.length ? str1 : str2;
    let masCorta = str1.length > str2.length ? str2 : str1;
    let longitudMax = masLarga.length;
    if (longitudMax === 0) return 1.0;
    return (longitudMax - distanciaLevenshtein(masLarga, masCorta)) / parseFloat(longitudMax);
}

function esParecido(usuarioTexto, bdTexto) {
    if (bdTexto.includes(usuarioTexto)) return true;

    const palabrasUsuario = usuarioTexto.split(" ").filter(p => p.length > 0);
    const palabrasBD = bdTexto.split(" ").filter(p => p.length > 0);

    if (palabrasUsuario.length === 0) return false;

    for (let pUser of palabrasUsuario) {
        let encontroParecida = false;
        for (let pBD of palabrasBD) {
            if (pUser.length <= 2) {
                if (pUser === pBD) { encontroParecida = true; break; }
            } else {
                if (calcularSimilitud(pUser, pBD) >= 0.75) { 
                    encontroParecida = true; 
                    break; 
                }
            }
        }
        if (!encontroParecida) return false;
    }
    return true;
}  

// --- Backend del bot de WhatsApp (functions/bot, contrato en AGENTE_API.md) ---
Object.assign(exports, require("./bot"));

// Un lote se termina solo al quedarse sin unidades (y se reabre si las recupera) — ver lotes-auto.js.
exports.onLoteActualizado = require("./lotes-auto").onLoteActualizado;

// Lo que se escanea al armar un pedido se descuenta solo de la lista de stock de /operativo (stock-escaneo.js).
const stockEscaneo = require("./stock-escaneo");
exports.onPedidoStockEscaneo = stockEscaneo.onPedidoStockEscaneo;
exports.onSalidaDepositoStock = stockEscaneo.onSalidaDepositoStock;
