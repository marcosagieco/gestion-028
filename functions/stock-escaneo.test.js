// Pruebas de las listas de stock de /operativo con el escaneo (compartido/stockLista.mjs y stock-escaneo.js).
// Correr: node functions/stock-escaneo.test.js
"use strict";
const L = require("./compartido/stockLista.mjs");
const { _objetivoDe: objetivoDe } = require("./stock-escaneo");

let fallas = 0;
function ok(nombre, cond, detalle) {
  console.log((cond ? "OK   - " : "FALLA - ") + nombre + (cond || detalle === undefined ? "" : "\n        " + JSON.stringify(detalle).slice(0, 700)));
  if (!cond) fallas++;
}

const NIC = [
  "STOCK ACTUALIZADO VAPES", "", "⸻", "",
  "👑 FUME PRO 30K", "", "Black Ice 🖤🧊 (4)", "Lush Ice 🍉 (1)", "", "⸻", "",
  "⚡ IGNITE V400 ICE 40K", "", "Strawberry 🍓 (1)", "", "⸻", "",
  "🔥 FLAVOR BEAST 50K", "", "Miami Mint 🌴 (5)", "Rainbow Skitts 🌈 (7)",
].join("\n");
const THC = "STOCK THC\n\n💎 CÁPSULAS 028 1ML PREMIUM\n\nGelato 🍦\nBH Sativa (2)";
const op = { stockNicotinaTexto: NIC, stockThcTexto: THC };
const ref = (modelo, sabor, campo = "stockNicotinaTexto") => ({ campo, modelo: L.claveDe(modelo), sabor: L.claveDe(sabor) });
const BLACK = ref("FUME PRO 30K", "Black Ice"), LUSH = ref("FUME PRO 30K", "Lush Ice"), STRAW = ref("IGNITE V400 ICE 40K", "Strawberry");

// ── lectura ──
const lineas = L.lineasDeStock(op);
ok("lee todos los sabores de las dos listas", lineas.length === 7, lineas.map((l) => l.sabor));
ok("sabor limpio y con su cantidad", lineas[0].sabor === "Black Ice" && lineas[0].cantidad === 4 && lineas[0].modelo === "FUME PRO 30K", lineas[0]);
ok("sin cantidad (THC) queda null", lineas.find((l) => l.sabor === "Gelato").cantidad === null);
ok("la clave no cambia con emojis", L.claveDe("🐉Dragon  Strawnana❄️ (1)") === L.claveDe("Dragon Strawnana"));

// ── refDeItem ──
ok("ítem con renglón propio", L.refDeItem(op, { operativo: BLACK }) === BLACK);
ok("código con renglón aprendido", L.refDeItem(op, { codigo: "77" }, { 77: { operativo: LUSH } }) === LUSH);
const porNombre = L.refDeItem(op, { product: "Fume Pro", variant: "Black Ice" }, {});
ok("por nombre, si hay uno solo", porNombre && L.claveRef(porNombre) === L.claveRef(BLACK), porNombre);
ok("por nombre que no está: null", L.refDeItem(op, { product: "Elfbar Ice King", variant: "Peach" }, {}) === null);

// ── descontar ──
let r = L.sincronizarStock(op, [], [{ ref: BLACK, cantidad: 1 }]);
ok("descuenta 1", /Black Ice 🖤🧊 \(3\)/.test(r.cambios.stockNicotinaTexto) && r.aplicado[0].descontado === 1, r);
ok("no toca nada más", r.cambios.stockNicotinaTexto.split("\n").filter((l, i) => l !== NIC.split("\n")[i]).length === 1);
const op1 = { ...op, ...r.cambios };
const again = L.sincronizarStock(op1, r.aplicado, [{ ref: BLACK, cantidad: 1 }]);
ok("volver a sincronizar lo mismo no cambia nada", Object.keys(again.cambios).length === 0 && again.movimientos.length === 0, again);

r = L.sincronizarStock(op, [], [{ ref: LUSH, cantidad: 1 }]);
ok("llega a 0: se borra el renglón", !/Lush Ice/.test(r.cambios.stockNicotinaTexto) && /FUME PRO 30K/.test(r.cambios.stockNicotinaTexto), r.cambios);
ok("guarda el renglón para devolverlo", r.aplicado[0].linea === "Lush Ice 🍉 (1)" && r.aplicado[0].titulo === "👑 FUME PRO 30K", r.aplicado);

r = L.sincronizarStock(op, [], [{ ref: STRAW, cantidad: 1 }]);
const sinIgnite = r.cambios.stockNicotinaTexto;
ok("último sabor del modelo: se borra también el título", !/IGNITE/.test(sinIgnite) && !/Strawberry/.test(sinIgnite), sinIgnite);
ok("no quedan separadores seguidos", !/⸻\s*\n\s*⸻/.test(sinIgnite), sinIgnite);

// ── devolver (pedido cancelado) ──
const opB = { ...op, ...r.cambios };
const dev = L.sincronizarStock(opB, r.aplicado, []);
ok("cancelado: vuelve el modelo con su sabor", /IGNITE V400 ICE 40K\n\nStrawberry 🍓 \(1\)/.test(dev.cambios.stockNicotinaTexto) && dev.aplicado.length === 0, dev);
const lush = L.sincronizarStock(op, [], [{ ref: LUSH, cantidad: 1 }]);
const devLush = L.sincronizarStock({ ...op, ...lush.cambios }, lush.aplicado, []);
ok("cancelado: el sabor vuelve debajo de su modelo", /Black Ice 🖤🧊 \(4\)\nLush Ice 🍉 \(1\)/.test(devLush.cambios.stockNicotinaTexto), devLush.cambios);

// ── corregir el escaneo ──
const dos = L.sincronizarStock(op, [], [{ ref: BLACK, cantidad: 3 }]);
const uno = L.sincronizarStock({ ...op, ...dos.cambios }, dos.aplicado, [{ ref: BLACK, cantidad: 1 }]);
ok("corrigió de 3 a 1: devuelve 2", /Black Ice 🖤🧊 \(3\)/.test(uno.cambios.stockNicotinaTexto) && uno.aplicado[0].descontado === 1, uno);

// ── más de lo que hay / lo que no está / sin cantidad ──
const mucho = L.sincronizarStock(op, [], [{ ref: LUSH, cantidad: 3 }]);
ok("escanean 3 y había 1: se borra y descuenta 1", mucho.aplicado[0].descontado === 1 && mucho.movimientos[0].faltaron === 2, mucho);
const devMucho = L.sincronizarStock({ ...op, ...mucho.cambios }, mucho.aplicado, []);
ok("y al cancelar devuelve solo 1", /Lush Ice 🍉 \(1\)/.test(devMucho.cambios.stockNicotinaTexto), devMucho.cambios);
const fantasma = L.sincronizarStock(op, [], [{ ref: ref("VAPER FANTASMA", "Uva"), cantidad: 1 }]);
ok("no está en la lista: no toca nada", Object.keys(fantasma.cambios).length === 0 && fantasma.movimientos[0].estado === "no_estaba", fantasma);
const devF = L.sincronizarStock(op, fantasma.aplicado, []);
ok("y al cancelar no agrega nada", Object.keys(devF.cambios).length === 0, devF);
const gelato = L.sincronizarStock(op, [], [{ ref: ref("CÁPSULAS 028 1ML PREMIUM", "Gelato", "stockThcTexto"), cantidad: 1 }]);
ok("sin cantidad: no se toca", Object.keys(gelato.cambios).length === 0 && gelato.movimientos[0].estado === "sin_cantidad", gelato);
const bh = L.sincronizarStock(op, [], [{ ref: ref("CÁPSULAS 028 1ML PREMIUM", "BH Sativa", "stockThcTexto"), cantidad: 1 }]);
ok("THC con cantidad: descuenta", /BH Sativa \(1\)/.test(bh.cambios.stockThcTexto), bh.cambios);

// ── «No hay stock» saca el sabor ──
const ss = L.sacarDeLaLista(op, [{ producto: "Fume Pro", variante: "Black Ice" }, { producto: "Vaper Fantasma", variante: "Uva" }]);
ok("no hay stock: saca el renglón", !/Black Ice/.test(ss.cambios.stockNicotinaTexto) && ss.resultado[0].estado === "sacado" && ss.resultado[1].estado === "no_encontrado", ss);
const ssThc = L.sacarDeLaLista(op, [{ producto: "Cápsulas 028", variante: "Gelato" }]);
ok("no hay stock: saca también uno sin cantidad", !/Gelato/.test(ssThc.cambios.stockThcTexto), ssThc.cambios);

// ── juntar lo editado en /operativo con lo escaneado mientras tanto ──
const escaneado = L.sincronizarStock(op, [], [{ ref: BLACK, cantidad: 1 }, { ref: LUSH, cantidad: 1 }]).cambios.stockNicotinaTexto;
const editado = NIC.replace("Miami Mint 🌴 (5)", "Miami Mint 🌴 (12)").replace("Rainbow Skitts 🌈 (7)", "Rainbow Skitts 🌈 (7)\nTriple Berry (10)");
const j = L.juntarListas(NIC, editado, escaneado);
ok("juntar: queda lo que escribió la persona", /Miami Mint 🌴 \(12\)/.test(j.texto) && /Triple Berry \(10\)/.test(j.texto), j);
ok("juntar: y lo que descontó el escaneo", /Black Ice 🖤🧊 \(3\)/.test(j.texto) && !/Lush Ice/.test(j.texto) && j.aplicados === 2, j);
const pisado = L.juntarListas(NIC, NIC.replace("Black Ice 🖤🧊 (4)", "Black Ice 🖤🧊 (20)"), escaneado);
ok("juntar: si los dos tocaron el mismo sabor, gana la persona", /Black Ice 🖤🧊 \(20\)/.test(pisado.texto) && pisado.conflictos === 1, pisado);
const repuesto = L.juntarListas(sinIgnite, sinIgnite.replace("Miami Mint 🌴 (5)", "Miami Mint 🌴 (6)"), NIC);
ok("juntar: un modelo repuesto por un cancelado aparece", /IGNITE V400 ICE 40K/.test(repuesto.texto) && /Miami Mint 🌴 \(6\)/.test(repuesto.texto), repuesto);
ok("juntar: sin cambios afuera, devuelve lo escrito tal cual", L.juntarListas(NIC, editado, NIC).texto === editado);

// ── qué se descuenta por un pedido ──
const codigos = { 111: { product: "Fume Pro", variant: "Black Ice" } };
const ped = { estado: "armado", escaneoItems: [{ codigo: "111", product: "Fume Pro", variant: "Black Ice", cantidad: 2 }, { codigo: null, product: "Lush", variant: "", cantidad: 1, operativo: LUSH }, { codigo: "999", product: "Airpods", variant: "Único", cantidad: 1 }] };
const obj = objetivoDe(op, ped, codigos);
ok("pedido: resuelve los renglones", obj.objetivo.length === 2 && obj.sinRenglon.length === 1 && obj.sinRenglon[0] === "Airpods", obj);
ok("pedido cancelado: no descuenta nada", objetivoDe(op, { ...ped, estado: "cancelado" }, codigos).objetivo.length === 0);
ok("pedido borrado: no descuenta nada", objetivoDe(op, null, codigos).objetivo.length === 0);
ok("ítem marcado «no descuenta»: se saltea", objetivoDe(op, { estado: "armado", escaneoItems: [{ product: "X", cantidad: 1, noDescuenta: true }] }, {}).sinRenglon.length === 0);

// ── THC: no se escanea ni se descuenta ──
const opThc = { ...op, preciosThcTexto: "💰 LISTA PRECIOS THC - CLIENTES\n\n💨 CÁPSULAS THC\n\n💎 CÁPSULAS JEETER 1ML\n\n💰 1x $50.000\n\n🔥💎 HALF BAK’D SAUCED 4ML\n\n💰 1x $75.000", preciosVapesTexto: "❄️ *IGNITE V400 ICE 40K*\n1x $27.000\n🌌 *FUME PRO 30K*\n1x $25.000" };
ok("THC: cápsulas del stock", L.esItemThc(opThc, { producto: "Cápsulas 028 1ml Premium", variante: "BH Sativa" }));
ok("THC: cápsulas de la lista de precios", L.esItemThc(opThc, { producto: "CÁPSULAS JEETER 1ML", variante: "Berry White" }));
ok("THC: descartable con apóstrofe", L.esItemThc(opThc, { product: "Half Bak'd Sauced 4ml", variant: "Pink picasso" }));
ok("THC: dice THC", L.esItemThc(opThc, { producto: "Pen THC" }));
ok("nicotina: no es THC", !L.esItemThc(opThc, { producto: "Fume Pro 30K", variante: "Black Ice" }) && !L.esItemThc(opThc, { producto: "Ignite V400 Ice", variante: "Strawberry" }));
ok("perfume: no es THC", !L.esItemThc(opThc, { producto: "Perfume Asad", variante: "" }));
ok("lineasDeStock sin THC", L.lineasDeStock(opThc, { sinThc: true }).every((l) => l.campo !== L.CAMPO_THC) && L.lineasDeStock(opThc, { sinThc: true }).length === 5);
const conThc = objetivoDe(opThc, { estado: "armado", escaneoItems: [
  { product: "Cápsulas 028 1ml Premium", variant: "BH Sativa", cantidad: 1 },
  { product: "X", variant: "", cantidad: 1, operativo: ref("CÁPSULAS 028 1ML PREMIUM", "BH Sativa", "stockThcTexto") },
  { product: "Fume Pro", variant: "Black Ice", cantidad: 1 },
] }, {});
ok("pedido con THC: solo descuenta la nicotina", conThc.objetivo.length === 1 && L.claveRef(conThc.objetivo[0].ref) === L.claveRef(BLACK) && conThc.sinRenglon.length === 0, conThc);

console.log(fallas ? `\n${fallas} falla(s)` : "\nTodas pasaron.");
process.exit(fallas ? 1 : 0);
