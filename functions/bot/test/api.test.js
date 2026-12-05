// Tests de los endpoints del bot, con los dobles de ./dobles.js. Correr: node functions/bot/test/api.test.js
"use strict";
const { api, store, LISTAS, llamar, pedido, resumen, conHora, ok, resultados, guardadoEnStorage, hashCorto, setAntesTransaccion, LLEGO_RECIEN, paginasWeb } = require("./dobles");

async function main() {
  store["settings/operativo"] = { ...LISTAS, aliasActivo: "alias3", situacion: "demora", proximaSalida: "16:00", limitePorTanda: 10 };

  // ── auth ──
  {
    const r = await llamar(api.agentEstadoOperativo, { headers: {} });
    ok("sin X-Agent-Key -> 401", r.status === 401, r.body);
  }

  // ── precios: las listas reales del panel ──
  const CASOS = [
    ["Elfbar Ice King", 3, 75000], ["Ignite V400", 1, 27000], ["Ignite V400 Mix", 1, 29000],
    ["Elfbar Duke", 2, 46000], ["Elfbar TE", 1, 23000], ["Elfbar EB Create", 6, 112000],
    ["Cápsulas 028", 1, 45000], ["Cápsulas Blow Live Rosin", 1, 45000], ["Jeeter", 2, 90000],
    ["Buzz Gummies", 4, 44000], ["Dozo Live Rosin", 1, 60000], ["Eclaire Lattafa", 1, 75000],
    ["Khamrah", 1, 80000], ["9PM Night Out", 1, 75000], ["AirPods Pro", 1, 30000],
    ["Body Splash Victoria's Secret", 2, 50000], ["Adaptador 35W", 1, 22000],
    ["Adaptador 20W Original Apple", 1, 65000], ["Cable USB-C a Lightning", 1, 13000], ["Hawas Ice", 1, 60000],
  ];
  for (const [producto, cantidad, esperado] of CASOS) {
    const r = await resumen({ tipoEnvio: "correo", datosCorreo: { aSucursal: true }, items: [{ producto, cantidad }] });
    ok(`precio: ${cantidad}x ${producto} = ${esperado}`, r.body.total === esperado, r.body);
  }
  {
    const r = await resumen({ tipoEnvio: "correo", datosCorreo: { aSucursal: true }, items: [{ producto: "Elfbar", cantidad: 1 }] });
    ok("precio: un nombre ambiguo no elige ninguno", r.status === 400 && /más de un producto/.test(r.body.error), r.body);
  }
  {
    const r = await resumen({ tipoEnvio: "correo", datosCorreo: { aSucursal: true }, items: [{ producto: "Buzz Gummies", cantidad: 3 }] });
    ok("precio: una cantidad que no se vende se rechaza", r.status === 400 && /2x, 4x, 6x/.test(r.body.error), r.body);
  }
  {
    const r = await resumen({ tipoEnvio: "correo", datosCorreo: { aSucursal: true }, items: [{ producto: "Vaper Fantasma", cantidad: 1, precioUnitario: 1 }] });
    ok("precio: un producto que no está en las listas no se carga (ni con el precio del agente)", r.status === 400 && /no encontré/.test(r.body.error), r.body);
  }
  {
    store["settings/operativo"].ofertasTexto = "✨ OFERTAS DE LA SEMANA\n\n🔥 ELFBAR ICE KING 2x $45.000";
    const r = await resumen({ tipoEnvio: "correo", datosCorreo: { aSucursal: true }, items: [{ producto: "Elfbar Ice King", cantidad: 3 }] });
    ok("ofertas: pisan el combo de la lista (2x 45.000 + 1x 26.000)", r.body.total === 71000, r.body);
    store["settings/operativo"].ofertasTexto = "";
  }

  // ── moto ──
  {
    const r = await resumen({ medioPago: "efectivo" });
    ok("moto: el envío lo calcula el backend (mínimo $3.000)", r.body.ok && /Envío: \$3\.000/.test(r.body.mensaje), r.body);
    ok("moto: efectivo en CABA descuenta 1.500 del subtotal", r.body.total === 26000 + 3000 - 1500, r.body);
    ok("moto: la zona sale de la dirección", /Zona A/.test(r.body.mensaje), r.body.mensaje);
  }
  {
    const r = await resumen({ direccion: { texto: "Cabildo", altura: "2000", barrio: "Belgrano", piso: "3 B", depto: "3 B", referencias: "timbre 3B" } });
    ok("moto: una dirección partida en campos se arma entera", r.body.ok && r.body.mensaje.includes("Cabildo 2000, Belgrano, piso 3 B") && r.body.mensaje.includes("Ref: timbre 3B"), r.body);
    const r2 = await resumen({ direccion: "Cabildo 2000, Belgrano" });
    ok("moto: la dirección también puede venir como texto", r2.body.ok && r2.body.mensaje.includes("Cabildo 2000, Belgrano"), r2.body);
  }
  {
    const r = await resumen({ direccion: { texto: "Florida 500, San Nicolás" } });
    ok("moto: una calle llamada Florida no es la localidad de Florida", r.body.ok && !/Zona B/.test(r.body.mensaje), r.body);
  }
  {
    const r = await resumen({ direccion: { texto: "Mozart 3000, Villa Lugano" }, medioPago: "efectivo" });
    ok("moto: un barrio de CABA fuera del mapa igual entra y admite efectivo", r.body.ok, r.body);
  }
  {
    const r = await resumen({ direccion: { texto: "Maipú 1000, Olivos" }, medioPago: "efectivo" });
    ok("moto: Corredor Norte también admite efectivo", r.body.ok && /Descuento por efectivo/.test(r.body.mensaje), r.body);
    const r2 = await resumen({ direccion: { texto: "Maipú 1000, Olivos" } });
    ok("moto: Corredor Norte con transferencia sí", r2.body.ok, r2.body);
  }
  {
    const r = await resumen({ direccion: { texto: "Centenario 500, San Isidro" } });
    ok("moto: fuera de CABA y del Corredor Norte no entra", r.status === 400 && /no entra en moto/.test(r.body.error), r.body);
    const r2 = await resumen({ direccion: { texto: "Calle Inventada 123" } });
    ok("moto: una dirección que Google no ubica se rechaza", r2.status === 400 && /no pude ubicar/.test(r2.body.error), r2.body);
  }
  // Marcos y Lucio (27/11): la moto se cotiza por la ruta más rápida en moto; el Flash, por el camino más corto (18/11).
  {
    const { ubicar } = require("../envios");
    const corta = await ubicar("Cabildo 2000, Belgrano");
    global.__MOTO_MAS_LARGA = true;
    const rapida = await ubicar("Cabildo 2000, Belgrano");
    delete global.__MOTO_MAS_LARGA;
    ok("envíos: la moto usa la ruta más rápida aunque tenga más km", rapida.km > corta.km && rapida.monto >= corta.monto, { corta, rapida });
    ok("envíos: el Flash sigue con el camino más corto", rapida.kmFlash === corta.kmFlash && corta.kmFlash === corta.km, { corta, rapida });
  }
  {
    const r = await llamar(api.agentCotizarEnvio, { query: { direccion: "Maipú 1000, Olivos" } });
    ok("cotizar_envio: Olivos cubierto, con efectivo y con monto", r.body.cubiertoMoto && r.body.admiteEfectivo && r.body.monto >= 3000, r.body);
    const r2 = await llamar(api.agentCotizarEnvio, { query: { direccion: "Centenario 500, San Isidro" } });
    ok("cotizar_envio: San Isidro no cubierto y sin monto", r2.body.cubiertoMoto === false && r2.body.monto === null, r2.body);
    const r3 = await llamar(api.agentCotizarEnvio, { query: { direccion: "Calle Inventada 123" } });
    ok("cotizar_envio: dirección no encontrada", r3.body.ok && r3.body.encontrada === false, r3.body);
  }

  // ── descuento por efectivo: tramos sobre el subtotal, sin el envío ──
  for (const [items, off] of [
    [[{ producto: "Elfbar Ice King", cantidad: 1 }], 1500],
    [[{ producto: "Elfbar Ice King", cantidad: 1 }, { producto: "Elfbar Duke", cantidad: 1 }], 2500],
    [[{ producto: "Dozo Live Rosin", cantidad: 2 }], 5000],
    [[{ producto: "Elfbar Ice King", cantidad: 1 }, { producto: "Elfbar EB Create", cantidad: 1 }], 1500], // 48.000 + envío: el envío no lo sube de tramo
  ]) {
    const r = await resumen({ medioPago: "efectivo", items });
    ok(`efectivo: descuento de ${off}`, r.body.ok && r.body.mensaje.includes(`-$${off.toLocaleString("es-AR")}`), r.body);
  }

  // ── combos de baterías (lista propia del panel, con los nombres en minúscula) ──
  {
    const operativo = store["settings/operativo"];
    // Texto real del panel (8/10): la batería sola arriba de los combos. El adaptador original ya está
    // en la lista de Apple de prueba, bajo el título de su sección ("APPLE ORIGINAL").
    store["settings/operativo"] = { ...operativo,
      combosBateriasTexto: "🔋 LISTA PRECIOS BATERÍAS THC - CLIENTES\n\n━━━━━━━━━━━━━━━\n\n🖊️ BATERÍA PEN ELFTHC\n\n💨 Diseño tipo Pen\n🔌 Compatible con cápsulas rosca 510\n💎 Compacta, práctica y fácil de usar\n\n💰 1x $35.000\n\n━━━━━━━━━━━━━━━\n\n🔥 COMBOS DISPONIBLES\n\n🖊️ Batería ELFTHC + Cápsula 028 1ML\n💰 $70.000\n\n⚡ Batería TORUS + Cápsula 028 1ML\n💰 $75.000\n\n━━━━━━━━━━━━━━━\n\n💨 Elegí tu batería y llevátela lista con Cápsula 028 1ML.",
    };
    for (const [nombre, total] of [
      ["Batería ELFTHC + Cápsula 028 1ML", "70.000"],
      ["🖊️ Batería ELFTHC + Cápsula 028 1ML", "70.000"],
      ["BATERÍA ELFTHC + CÁPSULA 028", "70.000"],
      ["Batería TORUS + Cápsula 028 1ML", "75.000"],
      ["combo torus", "75.000"],
      ["Batería ELFTHC", "35.000"], // la batería sola no es el combo
      ["BATERÍA PEN ELFTHC", "35.000"],
      ["Cápsula 028", "45.000"], // la cápsula sola (lista THC, en plural) no es un combo
      ["Adaptador 20W", "65.000"],
    ]) {
      const r = await resumen({ medioPago: "transferencia", items: [{ producto: nombre, variante: "Pineapple Express", cantidad: 1 }] });
      ok(`combos: "${nombre}" sale $${total}`, r.body.ok && r.body.mensaje.includes(`$${total}`), r.body);
    }
    store["settings/operativo"] = operativo;
  }

  // ── uber ──
  {
    const r = await resumen({ tipoEnvio: "uber" });
    ok("uber: sin cotización del depósito no hay resumen", r.status === 400 && /pedir_cotizacion_flash/.test(r.body.error), r.body);
    await llamar(api.agentCrearCotizacionUber, { method: "POST", body: { idConversacion: "77", telefonoCliente: "+54 9 11 5869-6086" } });
    const [idCot] = Object.keys(store).filter((k) => k.startsWith("cotizaciones_uber/"));
    ok("uber: la cotización guarda el teléfono normalizado", store[idCot].telefonoCliente === "5491158696086", store[idCot]);
    const rPend = await llamar(api.agentCrearCotizacionUber, { method: "POST", body: { idConversacion: "77b", telefonoCliente: "+54 9 11 5869-6086" } });
    ok("uber: si ya hay cotización pendiente no crea otra", rPend.body.yaPendiente && Object.keys(store).filter((k) => k.startsWith("cotizaciones_uber/")).length === 1, rPend.body);
    store[idCot] = { ...store[idCot], estado: "cotizado", montoUber: 8500, resueltoEn: new Date(Date.now() - 4 * 3600e3).toISOString() };
    const r2 = await resumen({ tipoEnvio: "uber" });
    ok("uber: un precio de hace 4 horas bloquea el resumen y exige recotizar", r2.status === 409 && r2.body.cotizacionVencida && r2.body.necesitaRecotizacion, r2.body);
    store[idCot].resueltoEn = new Date().toISOString();
    const rVig = await llamar(api.agentCrearCotizacionUber, { method: "POST", body: { idConversacion: "77c", telefonoCliente: "+54 9 11 5869-6086" } });
    ok("uber: si ya hay cotización reciente devuelve el monto y no recotiza", rVig.body.yaCotizado && rVig.body.montoUber === 8500 && /vigente/.test(rVig.body.mensaje), rVig.body);
    const rOld = await llamar(api.agentCrearCotizacionUber, { method: "POST", body: { idConversacion: "88", telefonoCliente: "+54 9 11 2222-3333", direccion: "Cabildo 2000, Belgrano" } });
    store[`cotizaciones_uber/${rOld.body.id}`].createdAt = new Date(Date.now() - 31 * 60 * 1000).toISOString();
    const rOld2 = await llamar(api.agentCrearCotizacionUber, { method: "POST", body: { idConversacion: "88b", telefonoCliente: "+54 9 11 2222-3333", direccion: "Cabildo 2000, Belgrano" } });
    ok("uber: después de 30 min no crea otra cotización para la misma compra", rOld2.body.ok && rOld2.body.yaPendiente && rOld2.body.id === rOld.body.id, rOld2.body);
    const rDir = await llamar(api.agentCrearCotizacionUber, { method: "POST", body: { idConversacion: "99", telefonoCliente: "+54 9 11 3333-4444", direccion: "Cabildo 2000, Belgrano" } });
    const rDir2 = await llamar(api.agentCrearCotizacionUber, { method: "POST", body: { idConversacion: "99b", telefonoCliente: "+54 9 11 3333-4444", direccion: "Lacroze 2542, Colegiales" } });
    ok("uber: si cambia la dirección permite una nueva cotización aunque sea reciente", rDir2.body.ok && !rDir2.body.yaPendiente && rDir2.body.id !== rDir.body.id, rDir2.body);
    // La misma dirección escrita distinto (casos reales del 6/10) no pide otra cotización.
    for (const [n, a, b] of [
      ["10", "Av. del Libertador 5930, Belgrano, CABA, esquina Juramento", "Av. del Libertador 5930, entre Juramento y Echeverría, Belgrano, CABA. Coordenadas: -34.557,-58.447"],
      ["11", "Defensa 649, entre Chile y México, San Telmo", "Defensa 649, San Telmo"],
      ["12", "YPF de Av. Balbín y Av. General Paz, ubicación: https://maps.google.com/?q=-34.55,-58.49", "YPF de Av. Balbín y General Paz"],
      ["13", "Av. 9 de Julio 1200, CABA", "Avenida 9 de Julio 1200"],
    ]) {
      await llamar(api.agentCrearCotizacionUber, { method: "POST", body: { idConversacion: n, telefonoCliente: `+54 9 11 4444-00${n}`, direccion: a } });
      const rMisma = await llamar(api.agentCrearCotizacionUber, { method: "POST", body: { idConversacion: n + "b", telefonoCliente: `+54 9 11 4444-00${n}`, direccion: b } });
      ok(`uber: "${b.slice(0, 30)}…" es la misma dirección`, rMisma.body.yaPendiente, rMisma.body);
    }
    const rOtra = await llamar(api.agentCrearCotizacionUber, { method: "POST", body: { idConversacion: "14b", telefonoCliente: "+54 9 11 4444-0013", direccion: "Avenida 9 de Julio 1500" } });
    ok("uber: otra altura de la misma calle es otra dirección", rOtra.body.ok && !rOtra.body.yaPendiente, rOtra.body);
    // Una sola cotización por compra: sin respuesta en 45 minutos se le vuelve a avisar al depósito de la
    // misma; «No llegamos» vale para ese día; fuera de horario se pide igual y el bot dice cuándo se cotiza.
    {
      const flash = (tel, extra = {}) => llamar(api.agentCrearCotizacionUber, { method: "POST", body: { idConversacion: "1028", telefonoCliente: tel, direccion: "Avenida del Límite 2005, Ibarlucea", ...extra } });
      const deEse = (tel) => Object.keys(store).filter((k) => k.startsWith("cotizaciones_uber/") && store[k].telefonoCliente === tel);
      await conHora("2026-11-03T15:00:00", async () => {
        const nueva = await flash("5493415836038");
        ok("flash: una cotización nueva se le avisa al equipo", nueva.body.creada && nueva.body.avisarAlEquipo && !nueva.body.mensaje, nueva.body);
        store[`cotizaciones_uber/${nueva.body.id}`].createdAt = new Date(Date.now() - 50 * 60000).toISOString();
        const sinRespuesta = await flash("5493415836038");
        ok("flash: sin respuesta en 45 min se reavisa la misma, no se crea otra", sinRespuesta.body.yaPendiente && sinRespuesta.body.avisarAlEquipo && sinRespuesta.body.id === nueva.body.id && deEse("5493415836038").length === 1, sinRespuesta.body);
        const enseguida = await flash("5493415836038");
        ok("flash: recién reavisada no se vuelve a avisar", enseguida.body.yaPendiente && !enseguida.body.avisarAlEquipo, enseguida.body);
        Object.assign(store[`cotizaciones_uber/${nueva.body.id}`], { estado: "procesado", sinCoberturaUber: true, resueltoEn: new Date().toISOString(), procesadoEn: new Date().toISOString() });
        const mismoDia = await flash("5493415836038");
        ok("flash: «No llegamos» bloquea el resto del día", mismoDia.body.sinCobertura && /otro día/.test(mismoDia.body.mensaje), mismoDia.body);
      });
      await conHora("2026-11-04T14:00:00", async () => {
        const otroDia = await flash("5493415836038");
        ok("flash: al día siguiente se puede volver a pedir", otroDia.body.creada && otroDia.body.avisarAlEquipo, otroDia.body);
      });
      await conHora("2026-11-04T21:00:00", async () => {
        const noche = await flash("5491100001111");
        // Lucio (6/11): el Flash se cotiza a cualquier hora; fuera de horario solo espera la salida.
        ok("flash: fuera de horario se cotiza igual y dice cuándo sale", noche.body.creada && noche.body.avisarAlEquipo && /ya quedó pedida/.test(noche.body.mensaje)
          && /sale mañana a las 13:30/.test(noche.body.mensaje) && !/no se cotiza|desde las/.test(noche.body.mensaje), noche.body);
      });
      for (const k of Object.keys(store)) if (k.startsWith("cotizaciones_uber/") && ["5493415836038", "5491100001111"].includes(store[k].telefonoCliente)) delete store[k];
    }
    const r3 = await resumen({ tipoEnvio: "uber", envioSeguro: true });
    ok("uber: usa el monto que cargó el depósito + envío seguro", r3.body.total === 26000 + 8500 + 1990, r3.body);
    const r4 = await resumen({ tipoEnvio: "uber", medioPago: "efectivo" });
    ok("uber: nunca en efectivo", r4.status === 400, r4.body);
    const r5 = await conHora("2026-09-22T14:00:00", () => resumen({ tipoEnvio: "uber", horaSolicitada: "19:00" }));
    ok("uber: permite programar una salida futura dentro del horario", r5.body.ok && /19:00 \(horario pedido por el cliente\)/.test(r5.body.mensaje), r5.body);
    const r6 = await conHora("2026-09-22T14:00:00", () => resumen({ tipoEnvio: "uber", horaSolicitada: "13:00" }));
    ok("uber: rechaza una hora programada fuera del horario", r6.status === 400 && /13:30 y 20:00/.test(r6.body.error), r6.body);
    const r7 = await conHora("2026-09-22T20:00:00", async () => { const viejo = store[idCot].resueltoEn; store[idCot].resueltoEn = new Date().toISOString(); const r = await resumen({ tipoEnvio: "uber", horaSolicitada: "20:00" }); store[idCot].resueltoEn = viejo; return r; });
    ok("uber: a las 20:00 la hora pedida queda para la próxima salida (mañana) y el resumen lo avisa", r7.body.ok && /mañana, 23\/09, a las 20:00/.test(r7.body.mensaje), r7.body);
    // Anthony (4/11, 23:05): pidió las 13:30 de mañana, la próxima salida. Antes: «hoy ya no se puede» y no había resumen.
    const r7b = await conHora("2026-09-22T23:05:00", async () => { const viejo = store[idCot].resueltoEn; store[idCot].resueltoEn = new Date().toISOString(); const r = await resumen({ tipoEnvio: "uber", horaSolicitada: "13:30" }); store[idCot].resueltoEn = viejo; return r; });
    ok("uber: de noche, pedir la primera salida de mañana arma el resumen", r7b.body.ok && /mañana, 23\/09, a las 13:30/.test(r7b.body.mensaje), r7b.body);
    const r7c = await conHora("2026-09-22T14:00:00", () => resumen({ tipoEnvio: "uber", horaSolicitada: "13:30" }));
    ok("uber: una hora que ya pasó hoy no se programa", r7c.status === 400 && /primera salida disponible es hoy/.test(r7c.body.error), r7c.body);
    // Vicky (13/11): el agente mandó como «hora pedida» la próxima salida (13:30) y el resumen decía «horario pedido
    // por el cliente». La clienta no la había pedido. La hora de la próxima salida no se marca como pedida.
    const natural = await conHora("2026-09-22T14:00:00", () => resumen({ tipoEnvio: "uber" }));
    const horaNatural = (natural.body.mensaje || "").match(/a las (\d{2}:\d{2})/)?.[1];
    const mismaHora = await conHora("2026-09-22T14:00:00", () => resumen({ tipoEnvio: "uber", horaSolicitada: horaNatural }));
    ok("uber: la hora de la próxima salida no se marca como pedida por el cliente", horaNatural && mismaHora.body.ok && new RegExp(`a las ${horaNatural}`).test(mismaHora.body.mensaje)
      && !/horario pedido por el cliente/.test(mismaHora.body.mensaje), { horaNatural, mensaje: mismaHora.body.mensaje });
    const r8 = await resumen({ tipoEnvio: "moto", horaSolicitada: "19:00" });
    ok("moto: no acepta la hora programada de Uber", r8.status === 400 && /solo se puede programar para Uber/.test(r8.body.error), r8.body);
    const r9 = await conHora("2026-09-22T14:00:00", () => pedido({ tipoEnvio: "uber", horaSolicitada: "19:00", comprobante: { numero: "19000001" } }));
    const p9 = store[`pedidos/${r9.body.pedidoId}`];
    ok("uber: el pedido guarda la hora solicitada y la modalidad", r9.body.ok && p9?.tipoEnvio === "uber" && p9?.horaSolicitada === "19:00", p9);
  }
  {
    const r = await resumen({ envioSeguro: true });
    ok("envío seguro: en moto se ignora", r.body.ok && !/Envío seguro/.test(r.body.mensaje), r.body);
  }

  // ── correo ──
  {
    const r = await resumen({ tipoEnvio: "correo", datosCorreo: { aSucursal: false } });
    ok("correo: el envío no se suma al total, se paga a Vía Cargo", r.body.total === 26000 && /\$29\.000, se le paga a Vía Cargo/.test(r.body.mensaje), r.body);
    ok("correo: no lleva hora de salida (no va en las tandas)", !/🕐/.test(r.body.mensaje), r.body.mensaje);
    const r2 = await resumen({ tipoEnvio: "correo", medioPago: "efectivo", datosCorreo: { aSucursal: true } });
    ok("correo: nunca en efectivo", r2.status === 400, r2.body);
    const r3 = await resumen({ tipoEnvio: "correo" });
    ok("correo: pide sucursal o domicilio", r3.status === 400 && /sucursal o a domicilio/.test(r3.body.error), r3.body);
    const r4 = await pedido({ tipoEnvio: "correo", datosCorreo: { aSucursal: true, dni: "30111222" } });
    ok("correo: sin localidad ni CP no se carga", r4.status === 400 && /localidad/.test(r4.body.error) && /código postal/.test(r4.body.error), r4.body);
    const r5 = await pedido({ tipoEnvio: "correo", direccion: { texto: "Córdoba 1500, Rosario" }, datosCorreo: { aSucursal: true, dni: "30111222", localidad: "Rosario", cp: "2000" } });
    const p5 = store[`pedidos/${r5.body.pedidoId}`]; if(!r5.body.ok) console.log("DEBUG r5", JSON.stringify(r5));
    ok("correo: se carga en Retiro, con VÍA CARGO arriba para el depósito", r5.body.ok && p5.tipoEnvio === "retiro" && p5.mensaje.startsWith("📦 VÍA CARGO — SUCURSAL") && p5.datosCorreo.dni === "30111222", p5);
    ok("correo: al cliente le llega el resumen sin esa línea", !r5.body.mensaje.startsWith("📦 VÍA CARGO"), r5.body.mensaje);
  }

  // ── cargar el pedido ──
  {
    const r = await pedido({ comprobanteUrl: undefined });
    ok("pedido: por transferencia sin comprobante no se carga", r.status === 400 && /comprobante/.test(r.body.error), r.body);
    const r2 = await pedido({ cliente: "" });
    ok("pedido: sin nombre no se carga", r2.status === 400 && /a nombre de quién/.test(r2.body.error), r2.body);
  }
  {
    const r = await pedido({ comprobante: { numero: "0012345" } });
    const p = store[`pedidos/${r.body.pedidoId}`];
    ok("pedido: se carga pendiente con el total que vio el cliente", r.body.ok && p.estado === "pendiente" && p.total === 29000 && p.total === r.body.total, p);
    ok("pedido: guarda qué cuenta cobró (alias activo)", p.cuentaCobro === "alias3", p);
    ok("pedido: guarda la dirección con coordenadas y zona", p.direccion.zona === "A" && typeof p.direccion.lat === "number", p.direccion);
    ok("pedido: guarda la foto del comprobante en Storage", p.comprobanteImagen && guardadoEnStorage.some((f) => f.endsWith(`${r.body.pedidoId}.jpg`)), p.comprobanteImagen);
    ok("pedido: el mensaje del panel trae teléfono y comprobante", /Uma Bach — 5491158696086/.test(p.mensaje) && /Comprobante: 0012345/.test(p.mensaje), p.mensaje);
  }
  {
    const r = await pedido({ medioPago: "efectivo", comprobanteUrl: undefined });
    const p = store[`pedidos/${r.body.pedidoId}`];
    ok("pedido: en efectivo no pide comprobante ni asigna cuenta", r.body.ok && p.cuentaCobro === null, r.body);
  }
  {
    // Moto: al recibir (efectivo o transferencia cuando llega) y mitad y mitad.
    const r = await pedido({ medioPago: "al recibir", comprobanteUrl: undefined });
    const p = store[`pedidos/${r.body.pedidoId}`];
    ok("pedido: al recibir no pide comprobante, sin descuento ni cuenta", r.body.ok && p.cuentaCobro === null && p.montoDescuento === 0 && /al recibir \(efectivo o transferencia\)/.test(p.mensaje), r.body);
    const r2 = await pedido({ medioPago: "mitad y mitad", comprobanteUrl: undefined });
    ok("pedido: mitad y mitad pide el comprobante de la mitad", r2.status === 400 && /comprobante/.test(r2.body.error), r2.body);
    const r3 = await pedido({ medioPago: "mitad transferencia mitad efectivo" });
    const p3 = store[`pedidos/${r3.body.pedidoId}`];
    ok("pedido: mitad y mitad divide el total y asigna la cuenta, sin descuento",
      r3.body.ok && p3.montoDescuento === 0 && p3.montoTransferencia === Math.ceil(p3.total / 2) && p3.cuentaCobro === "alias3"
      && /A transferir ahora/.test(p3.mensaje) && /En efectivo al recibir/.test(p3.mensaje), p3);
    const r4 = await resumen({ tipoEnvio: "uber", medioPago: "al recibir" });
    ok("uber: nunca al recibir", r4.status === 400 && /solo por transferencia/.test(r4.body.error), r4.body);
    const r5 = await resumen({ tipoEnvio: "correo", medioPago: "mitad y mitad", datosCorreo: { aSucursal: true } });
    ok("correo: nunca mitad y mitad", r5.status === 400, r5.body);
  }
  {
    const guardados = Object.entries(store).filter(([k]) => k.startsWith("pedidos/"));
    for (const k of Object.keys(store)) if (k.startsWith("pedidos/")) delete store[k];
    const datos = {
      idConversacion: "485",
      idMensajeOrigen: "18106",
      comprobante: { numero: "182025450674" },
      publicidad: { red: "Facebook", anuncioId: "120247224284170068", titulo: "Entrega rápida en tu zona", llegoEn: "2026-10-30T03:31:32.000Z" },
    };
    const r1 = await pedido(datos);
    const r2 = await pedido(datos);
    const pedidosGuardados = Object.keys(store).filter((k) => k.startsWith("pedidos/"));
    const p = store[`pedidos/${r1.body.pedidoId}`];
    ok("pedido: el mismo mensaje no crea duplicados", r1.body.ok && r2.body.reutilizado === true && r1.body.pedidoId === r2.body.pedidoId && pedidosGuardados.length === 1, { r1: r1.body, r2: r2.body });
    ok("pedido: guarda trazabilidad de Chatwoot", p.idConversacion === "485" && p.idMensajeOrigen === "18106" && p.origen === "bot_n8n" && p.schemaVersion === 3, p);
    ok("pedido: guarda el anuncio del que vino el cliente", p.publicidad?.red === "facebook" && p.publicidad.anuncioId === "120247224284170068" && p.publicidad.titulo === "Entrega rápida en tu zona" && p.publicidad.llegoEn === "2026-10-30T03:31:32.000Z", p.publicidad);

    const estadoPendiente = await llamar(api.agentEstadoOperativo, { query: { telefono: "+54 9 11 5869-6086" } });
    ok("estado: un pedido pendiente nunca figura en camino", estadoPendiente.body.pedidoActual?.estado === "pendiente" && /todavía no figura como despachado/.test(estadoPendiente.body.pedidoActual.descripcion) && !estadoPendiente.body.pedidoActual.puedeAfirmarEnCamino, estadoPendiente.body.pedidoActual);
    store[`pedidos/${r1.body.pedidoId}`].estado = "armado";
    store[`pedidos/${r1.body.pedidoId}`].fechaSalida = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Argentina/Buenos_Aires',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    // El reparto que le toca depende de la hora (15:30 o 18:30): se pone en la calle ese.
    store[`recorridos/${p.repartidor === "moto2" ? "activo_moto2" : "activo"}`] = { estado: "en_calle", salidaEn: new Date().toISOString() };
    const estadoEnCalle = await llamar(api.agentEstadoOperativo, { query: { telefono: "5491158696086" } });
    ok("estado: moto solo puede decir en camino si el reparto salió", estadoEnCalle.body.pedidoActual?.puedeAfirmarEnCamino === true && /reparto ya está en la calle/.test(estadoEnCalle.body.pedidoActual.descripcion), estadoEnCalle.body.pedidoActual);

    delete store["recorridos/activo"];
    for (const k of Object.keys(store)) if (k.startsWith("pedidos/")) delete store[k];
    for (const [k, v] of guardados) store[k] = v;
  }

  // ── combos por modelo, mezclando sabores ──
  {
    const r = await resumen({ items: [{ producto: "Elfbar EB Create", variante: "Golden Berry", cantidad: 1 }, { producto: "Elfbar EB Create", variante: "Pink Lemonade", cantidad: 1 }] });
    ok("combo: 2 EB Create de sabores distintos = 2x $40.000", r.body.ok && r.body.mensaje.includes("Subtotal: $40.000"), r.body.mensaje);
    const r2 = await resumen({ items: [{ producto: "Buzz Gummies", variante: "Sandía", cantidad: 1 }, { producto: "Buzz Gummies", variante: "Uva", cantidad: 1 }] });
    ok("combo: 1 + 1 gummies de sabores distintos arman el pack de 2", r2.body.ok && r2.body.mensaje.includes("Subtotal: $25.000"), r2.body);
    const r3 = await resumen({ items: [{ producto: "Elfbar Ice King", variante: "Peach", cantidad: 2 }, { producto: "Elfbar EB Create", variante: "Golden Berry", cantidad: 1 }] });
    ok("combo: modelos distintos no se mezclan", r3.body.ok && r3.body.mensaje.includes("Subtotal: $71.000"), r3.body.mensaje);
    // La lista guardada sin el tachado: "2x $56.000 $52.000". Vale el último precio del renglón.
    const op = store["settings/operativo"];
    const lista = op.preciosVapesTexto;
    op.preciosVapesTexto = lista + "\n\n━━━━━━━━━━━━━\n\n👑 ELFBAR ICE KING 40K NUEVO\n💰 1x $28.000\n🔥 2x $56.000 $52.000\n🎁 5x $140.000 $122.500";
    const r4 = await llamar(api.agentCotizarProductos, { method: "POST", body: { items: ["Grape Ice", "Miami Mint", "Sour Apple Ice", "Strawberry Ice", "Peach"].map((variante) => ({ producto: "Elfbar Ice King 40K Nuevo", variante, cantidad: 1 })) } });
    ok("combo: con dos precios en el renglón vale el último (lista sin tachado)", r4.body.ok && r4.body.subtotal === 122500, r4.body);
    op.preciosVapesTexto = lista;
    // Formato del equipo (Mystery Box del Cyber, 2/11): "📦 BOX $100.000" bajo el título de la sección y
    // "Valuada en $120.000" / "Envío gratis desde $100.000", que no son precios.
    {
      const { parsearProductos } = require("../catalogo");
      const cajas = parsearProductos("🚀 *ENVÍO GRATIS EN CABA A PARTIR DE $100.000*\n\n━━━━━━━━━━━━━\n\n💨 *MYSTERY BOX DESCARTABLES*\n\n📦 *BOX $50.000*\n🎁 Valuada en *$65.000*\n\n📦 *BOX $100.000*\n🎁 Valuada en *$120.000*\n\n━━━━━━━━━━━━━\n\n🌸 *MYSTERY BOX PERFUMES*\n\n📦 *BOX $100.000*\n🎁 Valuada en *$120.000*\n\n━━━━━━━━━━━━━\n\n🚚 *Envío gratis en CABA desde $100.000*");
      ok("lista: «BOX $X» toma el nombre de su sección y «Valuada en» o «envío gratis desde» no son productos",
        JSON.stringify(cajas.map((p) => [p.nombre, p.precios[1]])) === JSON.stringify([["MYSTERY BOX DESCARTABLES DE 50 MIL", 50000], ["MYSTERY BOX DESCARTABLES DE 100 MIL", 100000], ["MYSTERY BOX PERFUMES", 100000]]), cajas.map((p) => p.nombre));
    }
    // La web escribe el sabor sin guion ("RAZZ B POP"); la lista de stock, con guion.
    const stock = op.stockNicotinaTexto;
    op.stockNicotinaTexto = stock + "\n\n━━━━━━━━━━━━━\n\n👾 SABOR GUION 50K\n\nStrawberry Razz B-Pop 🍓🫐🍬 (10)";
    op.preciosVapesTexto = lista + "\n\n━━━━━━━━━━━━━\n\n👾 SABOR GUION 50K\n💰 1x $25.000";
    const guion = await llamar(api.agentCotizarProductos, { method: "POST", body: { items: [{ producto: "Sabor Guion", variante: "STRAWBERRY RAZZ B POP", cantidad: 2 }] } });
    ok("sabor: «B POP» de la web es el «B-Pop» del stock", guion.body.ok && guion.body.subtotal === 50000, guion.body);
    op.stockNicotinaTexto = stock;
    op.preciosVapesTexto = lista;
    // Pedido armado en la web con cupón: se respeta el descuento y queda a la vista.
    const cupon = await resumen({ items: [{ producto: "Elfbar EB Create", variante: "Golden Berry", cantidad: 2 }], cuponWeb: "{\"codigo\":\"trato-myrx6b\",\"monto\":\"$5.300\"}" });
    ok("cupón web: descuenta el monto y lo muestra con el código", cupon.body.ok && /Cupón de la web TRATO-MYRX6B: -\$5\.300/.test(cupon.body.mensaje) && /Subtotal: \$40\.000/.test(cupon.body.mensaje), cupon.body.mensaje);
    const exagerado = await resumen({ items: [{ producto: "Elfbar EB Create", variante: "Golden Berry", cantidad: 2 }], cuponWeb: { codigo: "X", monto: 90000 } });
    ok("cupón web: un monto mayor que los productos no se aplica", exagerado.body.ok && !/Cupón/.test(exagerado.body.mensaje), exagerado.body.mensaje);
  }
  // ── preview: cotiza, pero no promete despacho hasta que el pedido quede cargado ──
  {
    const r = await conHora("2026-09-22T21:00:00", () => resumen());
    ok("preview: si no sale hoy lo avisa como condicional", r.body.ok && /^⚠️ OJO: SI CONFIRMÁS AHORA, SALE MAÑANA, 23\/09, A LAS/.test(r.body.mensaje), r.body.mensaje.slice(0, 100));
    const r2 = await conHora("2026-09-22T12:00:00", () => resumen());
    ok("preview: aclara que el pedido todavía no está registrado", r2.body.ok && /^⚠️ Todavía no está registrado para despacho/.test(r2.body.mensaje), r2.body.mensaje.slice(0, 120));
    ok("preview: la hora de salida queda condicionada a confirmar", /Si confirmás el pedido ahora, sale hoy, 22\/09, a las/.test(r2.body.mensaje) && !/🕐 Sale hoy/.test(r2.body.mensaje), r2.body.mensaje);
    const r3 = await conHora("2026-09-22T12:00:00", () => pedido({ comprobante: { numero: "0099999" } }));
    ok("pedido cargado: con comprobante sí promete salida", r3.body.ok && /🕐 Sale hoy, 22\/09, a las/.test(r3.body.mensaje), r3.body.mensaje);
  }

  // ── stock: se vende solo lo que está en las listas de stock del panel ──
  {
    const operativo = { ...store["settings/operativo"] };
    store["settings/operativo"] = { ...operativo,
      stockNicotinaTexto: "STOCK ACTUALIZADO VAPES\n\n⸻\n\n👑 ELFBAR ICE KING 40K\n\nPeach 🍑 (3)\nStrawberry Ice 🍓🧊 (0)\n\n⸻\n\n⚡ IGNITE V400 40K\n\nStrawberry Kiwi 🍓🥝 (5)\nStrawberry 🍓 (1)",
      stockThcTexto: "🔥 STOCK COMPLETO THC\n\n━━━━━━━━━━━━━━━\n\n💨 DESCARTABLES THC\n\n😠 DOZO LIVE ROSIN 2.5G\nAir Headz → ⚡ Sativa\n\n━━━━━━━━━━━━━━━\n\n🆕🍬 BUZZ GUMMIES THC" };
    const conStock = (item) => resumen({ items: [item] });
    const r1 = await conStock({ producto: "Elfbar Ice King", variante: "Peach", cantidad: 2 });
    ok("stock: con stock se vende", r1.body.ok, r1.body);
    const r2 = await conStock({ producto: "Elfbar Ice King", variante: "Peach", cantidad: 4 });
    ok("stock: no vende más de lo que hay", r2.status === 400 && /hay solo 3/.test(r2.body.error), r2.body);
    const r3 = await conStock({ producto: "Elfbar Ice King", variante: "Strawberry Ice", cantidad: 1 });
    ok("stock: un sabor en (0) no se vende", r3.status === 400 && /no hay stock/.test(r3.body.error), r3.body);
    const r4 = await conStock({ producto: "Elfbar Duke", variante: "Grape Ice", cantidad: 1 });
    ok("stock: un modelo que no está en el stock no se vende", r4.status === 400 && /no hay stock de ELFBAR DUKE/.test(r4.body.error), r4.body);
    const r5 = await conStock({ producto: "Cápsulas 028", variante: "", cantidad: 1 });
    ok("stock: cápsulas sin stock de THC no se venden", r5.status === 400 && /no hay stock/.test(r5.body.error), r5.body);
    const r6 = await conStock({ producto: "Dozo Live Rosin", variante: "Air Headz", cantidad: 1 });
    ok("stock: el Dozo (título pegado a la sección en precios) sí se vende", r6.body.ok, r6.body);
    const r7 = await conStock({ producto: "Buzz Gummies", variante: "", cantidad: 2 });
    ok("stock: un modelo sin sabores listados se vende", r7.body.ok, r7.body);
    const r8 = await conStock({ producto: "Ignite V400", variante: "Strawberry", cantidad: 2 });
    ok("stock: toma el sabor exacto (Strawberry, no Strawberry Kiwi)", r8.status === 400 && /hay solo 1/.test(r8.body.error), r8.body);
    const r9 = await conStock({ producto: "Eclaire Lattafa", variante: "", cantidad: 1 });
    ok("stock: los perfumes no tienen lista de stock y se venden", r9.body.ok, r9.body);

    // ── buscar_catalogo: el agente busca lo que pidió el cliente en vez de recibir el catálogo entero ──
    const buscar = (consulta) => llamar(api.agentBuscarCatalogo, { query: { consulta } });
    const b1 = await buscar("ice king");
    const ik = b1.body.resultados[0] || {};
    ok("catálogo: encuentra el Ice King con precio y sabores con stock", b1.body.ok && /ICE KING/.test(ik.nombre) && /1x \$26\.000/.test(ik.precios)
      && Array.isArray(ik.saboresConStock) && ik.saboresConStock.some((s) => /Peach.*\(3\)/.test(s)) && !ik.saboresConStock.some((s) => /Strawberry Ice/.test(s)), b1.body);
    const bloque = String(ik.bloqueStock || "");
    ok("catálogo: trae el bloque de stock del modelo tal cual la plantilla, sin los agotados", /ICE KING/.test(bloque.split("\n")[0]) && bloque.split("\n")[1] === ""
      && bloque.split("\n").slice(2).length === ik.saboresConStock.length && bloque.includes("(3)") && !/Strawberry Ice/.test(bloque), bloque);
    const b2 = await buscar("tenes dozo?");
    ok("catálogo: busca en THC y saca las palabras genéricas", b2.body.resultados.some((r) => r.lista === "PRECIOS_THC" && /DOZO/.test(r.nombre)), b2.body);
    const b3 = await buscar("elfbar duke");
    const duke = b3.body.resultados.find((r) => /DUKE/.test(r.nombre));
    ok("catálogo: un modelo con precio pero sin stock dice sin stock", duke && duke.saboresConStock === "sin stock", b3.body);
    const b4 = await buscar("eclaire");
    ok("catálogo: perfumes sin lista de stock no traen sabores", b4.body.resultados[0] && !("saboresConStock" in b4.body.resultados[0]), b4.body);
    const b5 = await buscar("producto inventado xyz");
    ok("catálogo: si no encuentra nada devuelve el índice para ofrecer lo más parecido", !b5.body.resultados.length && b5.body.indice && b5.body.indice.PRECIOS_VAPES && /no lo tenemos\. No lo busques de nuevo/.test(b5.body.nota), b5.body);
    const b6 = await buscar("que vapes tenes");
    ok("catálogo: una consulta general no busca, devuelve el índice", !b6.body.resultados.length && /plantilla/.test(b6.body.nota), b6.body);
    ok("catálogo: devuelve pocos resultados, no la lista entera", (await buscar("elfbar")).body.resultados.length <= 6);
    const b7 = await buscar("strawberry kiwi");
    ok("catálogo: busca también por sabor con stock", b7.body.resultados.length >= 1 && /^IGNITE V400$/.test(b7.body.resultados[0].nombre)
      && b7.body.resultados.every((r) => Array.isArray(r.saboresConStock) && r.saboresConStock.some((x) => /Strawberry Kiwi/.test(x))), b7.body);
    const b8 = await buscar("strawberry ice");
    ok("catálogo: un sabor en (0) no cuenta como disponible", !b8.body.resultados.some((r) => /ICE KING/.test(r.nombre) && r.s === 1) && !b8.body.resultados.some((r) => Array.isArray(r.saboresConStock) && r.saboresConStock.some((x) => /Strawberry Ice/.test(x))), b8.body);
    // Mia (3/11): en precios «IGNITE V400», en stock «IGNITE V400 ICE». Es el mismo modelo; el MIX tiene su propio producto.
    store["settings/operativo"].stockNicotinaTexto = "STOCK\n\n⚡ IGNITE V400 ICE\n\nMiami Mint 🌴 (4)\nGrape Ice 🍇 (2)\n\n🧪 IGNITE V400 MIX\n\nMango Ice + Peach (3)";
    const b9 = await buscar("ignite v400");
    const v400 = b9.body.resultados.find((r) => r.nombre === "IGNITE V400"), mix = b9.body.resultados.find((r) => r.nombre === "IGNITE V400 MIX");
    ok("catálogo: un nombre de precios más corto que el de stock encuentra su stock", v400 && Array.isArray(v400.saboresConStock) && v400.saboresConStock.some((s) => /Miami Mint/.test(s))
      && !v400.saboresConStock.some((s) => /Mango/.test(s)) && mix && mix.saboresConStock.some((s) => /Mango Ice/.test(s)), b9.body);
    const r10 = await conStock({ producto: "Ignite V400", variante: "Grape Ice", cantidad: 1 });
    ok("stock: se vende el Ignite V400 aunque en stock se llame V400 ICE", r10.body.ok, r10.body);
    store["settings/operativo"] = operativo;
  }

  // ── estado operativo ──
  {
    const guardados = Object.entries(store).filter(([k]) => k.startsWith("pedidos/"));
    for (const k of Object.keys(store)) if (k.startsWith("pedidos/")) delete store[k];
    store["settings/operativo"] = { ...store["settings/operativo"], situacion: "demora" };
    const r = await conHora("2026-09-22T15:00:00", () => llamar(api.agentEstadoOperativo));
    ok("estado: manda el alias activo, nunca otro", r.body.plantillas.ALIAS.includes("tamelake358sa.eluter") && r.body.plantillas.ALIAS.includes("CVU: 0000510400000000001348") && !/028import\.gal?2?/.test(r.body.plantillas.ALIAS), r.body.plantillas.ALIAS);
    ok("estado: manda las listas del panel", r.body.plantillas.PRECIOS_VAPES === LISTAS.preciosVapesTexto.trim(), null);
    ok("estado: demora del día y tandas independientes", /2 hs/.test(r.body.demora) && r.body.plantillas.FORMAS_DE_ENTREGA.includes("15:30"), r.body);
    ok("estado: manda comunidad y regla de Tame Lake", /COMUNIDAD 028 IMPORT/.test(r.body.plantillas.COMUNIDAD) && /30718603702/.test(r.body.plantillas.COMPROBANTES_VALIDOS), r.body.plantillas);
    const aliasGuardado = store["settings/operativo"].aliasActivo;
    for (const [alias, titular, cbu] of [
      ["alias1", "Lucio Felix Bunge", "0070194130004014092980"],
      ["alias2", "Marcos Agustin Gieco", "0070181130004057764295"],
      ["alias3", "Tame Lake S.A.", "0000510400000000001348"],
      ["alias4", "Lucio Bunge", "0000137902554316992947"],
    ]) {
      store["settings/operativo"].aliasActivo = alias;
      const estado = await llamar(api.agentEstadoOperativo);
      const regla = estado.body.plantillas.COMPROBANTES_VALIDOS;
      ok(`comprobantes: ${alias} identifica su titular, CBU y cuenta activa`, regla.includes(titular) && regla.includes(cbu) && estado.body.plantillas.ALIAS.includes(cbu.slice(-6)) && regla.includes("$5.000"), regla);
    }
    store["settings/operativo"].aliasActivo = "desconocido";
    const fallback = await llamar(api.agentEstadoOperativo);
    ok("comprobantes: alias inválido usa Galicia tanto en pago como en validación", fallback.body.plantillas.ALIAS.includes("Lucio Felix Bunge") && fallback.body.plantillas.COMPROBANTES_VALIDOS.includes("alias 028import.gl"), fallback.body.plantillas);
    store["settings/operativo"].aliasActivo = aliasGuardado;

    const cola = async (n, extra = {}) => {
      for (const k of Object.keys(store)) if (k.startsWith("pedidos/")) delete store[k];
      for (let i = 0; i < n; i++) store[`pedidos/demora${i}`] = { estado: "pendiente", tipoEnvio: "moto" };
      store["settings/operativo"] = { ...store["settings/operativo"], situacion: "sin_demora", ...extra };
      return (await conHora("2026-09-22T15:00:00", () => llamar(api.agentEstadoOperativo))).body.demora;
    };
    ok("estado: con 5 pedidos la demora sube a 2 hs", /2 hs/.test(await cola(5)), null);
    ok("estado: con 8 pedidos la demora sube a 2:30 hs", /2:30 hs/.test(await cola(8)), null);
    ok("estado: con 11 pedidos la demora sube a más de 3 hs", /más de 3 hs/.test(await cola(11)), null);
    ok("estado: solo mañana le gana a la demora automática", /sale mañana/.test(await cola(11, { situacion: "solo_manana" })), null);
    for (const k of Object.keys(store)) if (k.startsWith("pedidos/")) delete store[k];
    for (const [k, v] of guardados) store[k] = v;
    store["settings/operativo"] = { ...store["settings/operativo"], situacion: "demora" };
  }

  // ── salida: en qué tanda sale un pedido nuevo ──
  {
    // Depende de cuántos pedidos de moto/Uber hay sin completar: la cola se arma a mano.
    const guardados = Object.entries(store).filter(([k]) => k.startsWith("pedidos/"));
    const operativo = { ...store["settings/operativo"] };
    const salidaCon = async (hora, enCola, extra = {}, campo = "salidaUber") => {
      extra = { diasSinDespacho: ["2026-09-27"], ...extra }; // el domingo 27/9 cargado en el panel
      for (const k of Object.keys(store)) if (k.startsWith("pedidos/")) delete store[k];
      for (let i = 0; i < enCola; i++) store[`pedidos/cola${i}`] = { estado: "pendiente", tipoEnvio: i % 3 ? "moto" : "uber" };
      for (let i = 0; i < 30; i++) store[`pedidos/armado${i}`] = { estado: "armado", tipoEnvio: "uber" }; // ya salieron: no ocupan lugar
      store["pedidos/unRetiro"] = { estado: "pendiente", tipoEnvio: "retiro" }; // retiro y correo no ocupan tanda
      store["settings/operativo"] = { ...operativo, proximaSalida: "", ...extra };
      const x = await conHora(hora, () => llamar(api.agentEstadoOperativo));
      const v = campo === "salida" ? x.body.opcionesMoto[0] : x.body[campo]; return v ? `${v.dia} ${v.hora}` : "ninguna";
    };
    const casos = [
      ["martes 04:00: hoy en la primera tanda", "2026-09-22T04:00:00", 0, "hoy 13:30"],
      ["miércoles 04:00: hoy 13:30", "2026-09-23T04:00:00", 0, "hoy 13:30"],
      ["domingo 04:00: hoy 17:00", "2026-10-04T04:00:00", 0, "hoy 17:00"],
      ["domingo 17:10: también cada 30 min", "2026-10-04T17:10:00", 0, "hoy 17:30"],
      ["16:50 con 9 en cola: entra en la de las 17:00", "2026-09-22T16:50:00", 9, "hoy 17:00"],
      ["16:50 con 10 en cola: tanda llena, sale 17:30", "2026-09-22T16:50:00", 10, "hoy 17:30"],
      ["16:50 con 25 en cola: dos tandas llenas, sale 18:00", "2026-09-22T16:50:00", 25, "hoy 18:00"],
      ["19:59: todavía entra en la de las 20:00", "2026-09-22T19:59:00", 0, "hoy 20:00"],
      ["20:00: ya sale mañana", "2026-09-22T20:00:00", 0, "mañana 13:30"],
      ["martes 21:00: mañana miércoles 13:30", "2026-09-22T21:00:00", 0, "mañana 13:30"],
      ["sábado 22:00: mañana domingo 17:00", "2026-10-03T22:00:00", 0, "mañana 17:00"],
      ["19:40 con 30 en cola: hoy no entra, mañana en la tercera", "2026-09-22T19:40:00", 30, "mañana 14:30"],
      ["domingo 27/9 sin despacho: sábado 22:00 sale el lunes", "2026-09-26T22:00:00", 0, "el lunes 13:30"],
      ["domingo 27/9 sin despacho: el domingo al mediodía sale mañana (lunes)", "2026-09-27T12:00:00", 0, "mañana 13:30"],
      ["sábado 26/9 a la tarde sale hoy igual", "2026-09-26T15:10:00", 0, "hoy 15:30"],
    ];
    for (const [nombre, hora, enCola, esperado] of casos) {
      const s = await salidaCon(hora, enCola);
      ok("salida: " + nombre, s === esperado, s);
    }
    const d1 = await salidaCon("2026-09-26T22:00:00", 0, { diasSinDespacho: [] });
    ok("salida: sin días cargados en el panel, el domingo sale normal", d1 === "mañana 17:00", d1);
    const d2 = await salidaCon("2026-09-26T22:00:00", 0, { diasSinDespacho: ["2026-09-27", "2026-09-28"] });
    ok("salida: dos días seguidos sin despacho, sale el martes", d2 === "el martes 13:30", d2);
    const d3 = await salidaCon("2026-09-26T22:00:00", 0, { diasSinDespacho: ["27/9", 5, null] });
    ok("salida: fechas mal cargadas se ignoran", d3 === "mañana 17:00", d3);
    const d4 = await salidaCon("2026-09-27T12:00:00", 0, { salidasMoto: { primera: "16:00", segunda: "19:00" } }, "salida");
    ok("moto: un dia sin despacho respeta las nuevas tandas del panel", d4 === "mañana 16:00", d4);
    const s1 = await salidaCon("2026-09-22T15:00:00", 0, { situacion: "solo_manana" });
    ok("salida: si el panel dice que hoy no sale más, mañana", s1 === "mañana 13:30", s1);
    const s2 = await salidaCon("2026-09-22T16:50:00", 3, { limitePorTanda: 3 });
    ok("salida: usa el límite por tanda del panel", s2 === "hoy 17:30", s2);

    // La moto ofrece solo dos salidas y nunca una tanda a la hora exacta o anterior.
    const panel = [
      ["antes de primera", "2026-10-06T09:00:00", "hoy 15:30"],
      ["a las 15:30 solo segunda", "2026-10-06T15:30:00", "hoy 18:30"],
      ["a las 18:30 manana", "2026-10-06T18:30:00", "mañana 15:30"],
      ["cierre20 manana", "2026-10-06T20:00:00", "mañana 15:30"],
      ["solo manana prevalece", "2026-10-06T09:00:00", "mañana 15:30", { situacion: "solo_manana" }],
      ["horarios editados", "2026-10-06T16:00:00", "hoy 19:00", { salidasMoto: { primera: "16:00", segunda: "19:00" } }],
    ];
    for (const [nombre, hora, esperado, extra] of panel) {
      const s = await salidaCon(hora, 0, extra, "salida");
      ok("moto: " + nombre, s === esperado, s);
    }
    // La próxima salida es de la moto: el Uber sigue saliendo por tandas (con su cupo).
    const u1 = await salidaCon("2026-09-22T16:50:00", 0, { proximaSalida: "18:00" }, "salidaUber");
    ok("salida: el Uber no usa la próxima salida de moto", u1 === "hoy 17:00", u1);
    const u2 = await salidaCon("2026-09-22T16:50:00", 10, { proximaSalida: "18:00" }, "salidaUber");
    ok("salida: el Uber respeta el cupo de la tanda", u2 === "hoy 17:30", u2);
    const u3 = await salidaCon("2026-09-22T20:00:00", 0, {}, "salidaUber");
    ok("salida: el Uber desde las 20:00 sale mañana", u3 === "mañana 13:30", u3);

    for (const k of Object.keys(store)) if (k.startsWith("pedidos/")) delete store[k];
    for (const [k, v] of guardados) store[k] = v;
    store["settings/operativo"] = operativo; // tiene próxima salida 16:00
    const r = await conHora("2026-09-22T04:00:00", () => pedido({ comprobante: { numero: "0098765" } }));
    ok("salida: el pedido guarda fecha y hora de primera tanda", /🕐 Sale hoy, 22\/09, a las 15:30/.test(r.body.mensaje) && store[`pedidos/${r.body.pedidoId}`].fechaSalida === "2026-09-22", r.body);
  }

  // Cotizaciones con vencimiento: reloj, historial, renovación y concurrencia.
  {
    const guardado = structuredClone(store);
    try {
      for (const k of Object.keys(store)) delete store[k];
      store["settings/operativo"] = { ...LISTAS, aliasActivo: "alias3" };
      const tel = "5491176441787", destino = "Paraguay 4194, Palermo";
      const args = { idConversacion: "212", telefonoCliente: tel, direccion: destino };
      const solicitar = (extra) => llamar(api.agentCrearCotizacionUber, { method: "POST", body: { ...args, ...extra } });
      store["cotizaciones_uber/actual"] = { ...args, telefonoCliente: tel, estado: "procesado", montoUber: 6500, createdAt: "2026-10-23T15:50:00Z", resueltoEn: "2026-10-23T16:00:00Z", procesadoEn: "2026-10-23T16:00:02Z" };
      store["cotizaciones_uber/ajeno"] = { ...store["cotizaciones_uber/actual"], telefonoCliente: "5491132961912", montoUber: 20000 };
      await conHora("2026-10-23T13:44:59", async () => {
        const e = await llamar(api.agentEstadoOperativo, { query: { telefono: tel } });
        ok("45min: antes de vencer muestra 6500 y fecha de vencimiento", e.body.cotizacionUber.estado === "cotizado" && e.body.cotizacionUber.montoUber === 6500 && e.body.cotizacionUber.venceEn === "2026-10-23T16:45:00.000Z", e.body.cotizacionUber);
        const precio = await solicitar({});
        ok("45min: no duplica ni mezcla teléfonos con conversación migrada", precio.body.creada === false && precio.body.yaCotizado && precio.body.montoUber === 6500, precio.body);
        const total = await resumen({ telefono: tel, tipoEnvio: "uber", direccion: { texto: destino } });
        ok("45min: resumen usa precio vigente", total.body.ok && total.body.total === 32500, total.body);
      });
      await conHora("2026-10-23T13:45:01", async () => {
        const e = await llamar(api.agentEstadoOperativo, { query: { telefono: tel } });
        ok("45min: vencimiento no reinicia al marcar procesado", e.body.cotizacionUber.estado === "vencido" && !e.body.cotizacionUber.montoUber && e.body.cotizacionUber.necesitaRecotizacion, e.body.cotizacionUber);
        const total = await resumen({ telefono: tel, tipoEnvio: "uber", direccion: { texto: destino } });
        ok("45min: precio vencido bloquea resumen y pide nueva cotización", total.status === 409 && total.body.cotizacionVencida && total.body.necesitaRecotizacion, total.body);
        // Si ya transfirió, el precio que se le pasó vale: se carga con ese, sin recotizar.
        const antesDelPago = structuredClone(store);
        const pago = await pedido({ telefono: tel, tipoEnvio: "uber", direccion: { texto: destino }, comprobante: { numero: "pago-vencido", monto: 32500 } });
        const cargado = store[`pedidos/${pago.body.pedidoId}`];
        ok("45min: si ya transfirió carga con el precio que se le pasó", pago.body.ok && cargado?.valorEnvio === 6500 && cargado.total === 32500, pago.body);
        for (const k of Object.keys(store)) delete store[k];
        Object.assign(store, antesDelPago);
        store["cotizaciones_uber/recotizando"] = { ...args, estado: "pendiente", montoUber: null, createdAt: "2026-10-23T16:46:00Z" };
        const conPendiente = await pedido({ telefono: tel, tipoEnvio: "uber", direccion: { texto: destino }, comprobante: { numero: "pago-vencido-2", monto: 32500 } });
        ok("45min: ya transfirió y hay recotización pendiente: carga con el precio que se le pasó", conPendiente.body.ok && store[`pedidos/${conPendiente.body.pedidoId}`]?.valorEnvio === 6500, conPendiente.body);
        for (const k of Object.keys(store)) delete store[k];
        Object.assign(store, antesDelPago);
        const seis = await Promise.all(Array.from({ length: 6 }, () => solicitar({})));
        ok("45min: seis renovaciones simultáneas crean una sola", seis.filter(x => x.body.creada).length === 1 && new Set(seis.map(x => x.body.id)).size === 1, seis.map(x => x.body));
        const nueva = seis.find(x => x.body.creada).body;
        ok("45min: nueva solicitud incluye el aviso exacto de vencimiento", nueva.recotizacionPorVencimiento && nueva.mensaje === "como pasaron más de 45 minutos, te tengo que cotizar el Uber de vuelta", nueva);
        const e2 = await llamar(api.agentEstadoOperativo, { query: { telefono: tel } });
        ok("45min: renovación pendiente reemplaza el precio anterior", e2.body.cotizacionUber.estado === "pendiente" && !e2.body.cotizacionUber.montoUber, e2.body.cotizacionUber);
        const repetida = await solicitar({});
        ok("45min: mensaje repetido no abre otra ni repite el aviso", repetida.body.yaPendiente && repetida.body.creada === false && !repetida.body.recotizacionPorVencimiento, repetida.body);
        store["cotizaciones_uber/" + nueva.id] = { ...store["cotizaciones_uber/" + nueva.id], estado: "procesado", montoUber: 7200, resueltoEn: "2026-10-23T16:46:00Z" };
        await conHora("2026-10-23T13:47:00", async () => {
          const n = await solicitar({});
          ok("45min: renovación resuelta usa el precio nuevo, no uno histórico", n.body.yaCotizado && n.body.montoUber === 7200, n.body);
          const t = await resumen({ telefono: tel, tipoEnvio: "uber", direccion: { texto: destino } });
          ok("45min: el total usa los 7200 de la renovación", t.body.ok && t.body.total === 33200, t.body);
          const ref = await solicitar({ direccion: destino + ", piso 3, para las 18:00 con seguro" });
          ok("45min: piso, seguro y horario no duplican una cotización vigente", ref.body.yaCotizado && ref.body.montoUber === 7200, ref.body);
          const otra = await solicitar({ direccion: "Paraguay 4500, Palermo" });
          ok("45min: cambio completo de altura habilita nueva cotización", otra.body.creada && otra.body.id !== nueva.id, otra.body);
        });
      });
      for (const k of Object.keys(store)) if (k.startsWith("cotizaciones_uber/") && k !== "cotizaciones_uber/actual" && k !== "cotizaciones_uber/ajeno") delete store[k];
      await conHora("2026-10-26T13:40:00", async () => {
        const viejo = await solicitar({});
        ok("compra nueva: después de varios días no arrastra el aviso de vencimiento histórico", viejo.body.creada && !viejo.body.recotizacionPorVencimiento && !viejo.body.montoUber, viejo.body);
      });
    } finally {
      for (const k of Object.keys(store)) delete store[k];
      Object.assign(store, guardado);
    }
  }

  // ── avisos de cotización de Uber: el bot los busca cada minuto ──
  {
    const guardado = { ...store };
    for (const k of Object.keys(store)) if (k.startsWith("cotizaciones_uber/") || k.startsWith("pedidos/")) delete store[k];
    const hace = (min) => new Date(Date.now() - min * 60000).toISOString();
    const nueva = (id, tel, extra) => { store["cotizaciones_uber/" + id] = { idConversacion: id, telefonoCliente: tel, direccion: "Paraguay 4500, Palermo", createdAt: hace(10), ...extra }; };
    const buscar = () => llamar(api.agentAvisosCotizacionUber, { method: "GET" });
    const confirmar = (id) => llamar(api.agentAvisosCotizacionUber, { method: "POST", body: { id, enviadoEn: "2026-10-28T15:00:00.000Z" } });
    nueva("77", "5491100000077", { estado: "cotizado", montoUber: 8500, resueltoEn: hace(2) });
    nueva("78", "5491100000078", { estado: "no_llegamos", resueltoEn: hace(2) });
    nueva("79", "5491100000079", { estado: "cotizado", montoUber: 9000, resueltoEn: hace(2), canceladaEn: hace(1) });
    nueva("80", "5491100000080", { estado: "cotizado", montoUber: 9000, resueltoEn: hace(2) });
    store["pedidos/ya-compro"] = { telefono: "5491100000080", estado: "pendiente", createdAt: hace(1) };
    nueva("81", "5491100000081", { estado: "cotizado", montoUber: 9000, createdAt: hace(90), resueltoEn: hace(60) });
    nueva("82", "5491100000082", { estado: "pendiente" });
    const r = await buscar();
    const ids = r.body.avisos.map((a) => a.id).sort();
    ok("avisos uber: devuelve el precio con la conversación, el teléfono y el monto", r.body.avisos.find((a) => a.id === "77")?.montoUber === 8500 && r.body.avisos.find((a) => a.id === "77").idConversacion === "77", r.body);
    ok("avisos uber: el «no llegamos» va sin monto", r.body.avisos.find((a) => a.id === "78")?.noLlegamos === true && !("montoUber" in r.body.avisos.find((a) => a.id === "78")), r.body);
    ok("avisos uber: no avisa canceladas, ya compradas, vencidas ni pendientes", JSON.stringify(ids) === JSON.stringify(["77", "78"]), ids);
    ok("avisos uber: la que venció sin avisar queda cerrada (el panel no la muestra «Enviando…»)", store["cotizaciones_uber/81"].estado === "procesado" && store["cotizaciones_uber/81"].avisoNoEnviado === true, store["cotizaciones_uber/81"]);
    const c = await confirmar("77");
    ok("avisos uber: al confirmar queda procesado y el precio vale desde el envío", c.body.marcado && store["cotizaciones_uber/77"].estado === "procesado" && store["cotizaciones_uber/77"].informadoEn === "2026-10-28T15:00:00.000Z", store["cotizaciones_uber/77"]);
    await confirmar("78");
    ok("avisos uber: no llegamos queda procesado y sin cobertura", store["cotizaciones_uber/78"].estado === "procesado" && store["cotizaciones_uber/78"].sinCoberturaUber === true, store["cotizaciones_uber/78"]);
    ok("avisos uber: ya avisadas, no se vuelven a mandar", (await buscar()).body.avisos.length === 0 && (await confirmar("77")).body.marcado === false);
    for (const k of Object.keys(store)) delete store[k];
    Object.assign(store, guardado);
  }

  // ── estadísticas del bot: las manda n8n cada hora ──
  {
    const mandar = (dias) => llamar(api.agentEstadisticasBot, { method: "POST", body: { dias } });
    const r = await mandar([{ dia: "2026-10-28", mensajes: 120, clientes: 40, resumenes: 12, pedidos: 9, clientesConPedido: 8, abandonos: 4, derivaciones: { reclamo: 2, "precio mayorista!": 1 } }]);
    const d = store["bot_estadisticas/2026-10-28"];
    ok("estadísticas: guarda el día con sus contadores", r.body.ok && d.mensajes === 120 && d.clientes === 40 && d.pedidos === 9 && d.abandonos === 4, d);
    ok("estadísticas: derivaciones por motivo y total", d.derivaciones.reclamo === 2 && d.derivaciones.preciomayorista === 1 && d.totalDerivaciones === 3, d.derivaciones);
    await mandar([{ dia: "2026-10-28", mensajes: 130, clientes: -5, pedidos: "x" }]);
    ok("estadísticas: el día se reemplaza entero y lo inválido queda en 0", store["bot_estadisticas/2026-10-28"].mensajes === 130 && store["bot_estadisticas/2026-10-28"].clientes === 0 && store["bot_estadisticas/2026-10-28"].pedidos === 0 && store["bot_estadisticas/2026-10-28"].totalDerivaciones === 0, store["bot_estadisticas/2026-10-28"]);
    const mal = await mandar([{ dia: "28/10" }]);
    ok("estadísticas: rechaza un día mal escrito", mal.status === 400, mal.body);
    await mandar([{ dia: "2026-10-28", clientesPublicidad: 7, pedidosPublicidad: 2, porAnuncio: { "Entrega rápida en tu zona": { clientes: 5, pedidos: 2 }, "Promo 2.0 / nueva": { clientes: 2 } } }]);
    const pub = store["bot_estadisticas/2026-10-28"];
    ok("estadísticas: publicidad por día y por anuncio (claves válidas para Firestore)", pub.clientesPublicidad === 7 && pub.pedidosPublicidad === 2
      && pub.porAnuncio["Entrega rápida en tu zona"].pedidos === 2 && pub.porAnuncio["Promo 2 0 nueva"].clientes === 2 && pub.porAnuncio["Promo 2 0 nueva"].pedidos === 0, pub.porAnuncio);
    delete store["bot_estadisticas/2026-10-28"];
  }

  // ── campaña (CYBER 028): listas propias, precios por escalón y envío gratis, solo entre su inicio y su fin ──
  {
    const op = store["settings/operativo"];
    const antes = structuredClone(op);
    op.campania = {
      activa: true, nombre: "CYBER 028", inicio: "2026-11-02T00:00", fin: "2026-11-04T23:59", lanzamientoHasta: "2026-11-02T04:00",
      envioGratisDesde: 100000, mensaje: "Sorteo de $50.000 en la web: comprá y sumate a la comunidad.",
      preciosVapesTexto: "💰 LISTA CYBER 028\n\n👑 ELFBAR ICE KING\n💰 1x $26.000\n🔥 2x $25.000 c/u\n🔥 3x $24.000 c/u\n🎁 5x $23.000 c/u",
      // La caja nombra lo que trae: "Ice King" sigue siendo el descartable suelto.
      mysteryBoxTexto: "🎁 MYSTERY BOX\n\n━━━━━━━━━━━━━\n\n📦 MYSTERY BOX DE 50 MIL CAJA 1\nIce King + V500\n💰 ~$69.000~ *$50.000*",
    };
    const ice = (cantidad, extra = {}) => resumen({ items: [{ producto: "Ice King", variante: "Peach", cantidad }], ...extra });
    await conHora("2026-11-02T10:00:00", async () => {
      const cuatro = await ice(4);
      ok("cyber: 4 unidades pagan el precio de 3 c/u", cuatro.body.ok && /4x Ice King - Peach: \$96\.000/i.test(cuatro.body.mensaje) && !/Envío gratis/.test(cuatro.body.mensaje), cuatro.body.mensaje);
      const seis = await ice(6);
      ok("cyber: 6 unidades pagan el de 5 c/u y desde $100.000 el envío es gratis en CABA", seis.body.ok && /\$138\.000/.test(seis.body.mensaje) && /🎁 Envío gratis \(CYBER 028/.test(seis.body.mensaje) && seis.body.total === 138000, seis.body.mensaje);
      const olivos = await ice(6, { direccion: { texto: "Maipú 1000, Olivos" } });
      ok("cyber: fuera de CABA el envío se cobra", olivos.body.ok && !/Envío gratis/.test(olivos.body.mensaje) && olivos.body.total > 138000, olivos.body.mensaje);
      const caja = await resumen({ items: [{ producto: "Mystery Box de 50 mil caja 1", cantidad: 1 }] });
      ok("cyber: la Mystery Box se cobra y tiene envío gratis en CABA", caja.body.ok && caja.body.total === 50000 && /Mystery Box/.test(caja.body.mensaje), caja.body.mensaje);
      const estado = await llamar(api.agentEstadoOperativo);
      ok("cyber: el estado del día trae la campaña y sus listas", estado.body.campania?.nombre === "CYBER 028" && /LISTA CYBER 028/.test(estado.body.plantillas.PRECIOS_VAPES) && /MYSTERY BOX DE 50 MIL/.test(estado.body.plantillas.MYSTERY_BOX) && /Sorteo/.test(estado.body.campania.mensaje), estado.body.campania);
      const envio = await llamar(api.agentCotizarEnvio, { query: { direccion: "Cabildo 2000, Belgrano" } });
      ok("cyber: cotizar el envío avisa desde cuánto es gratis", envio.body.envioGratis?.desde === 100000 && envio.body.envioGratis.campania === "CYBER 028" && envio.body.envioGratis.conMysteryBox === true, envio.body);
    });
    await conHora("2026-11-02T03:00:00", async () => {
      const transferencia = await ice(1);
      ok("cyber: en el lanzamiento, pagando por transferencia el envío es gratis sin mínimo", transferencia.body.ok && /lanzamiento/.test(transferencia.body.mensaje) && transferencia.body.total === 26000, transferencia.body.mensaje);
      const efectivo = await ice(1, { medioPago: "efectivo" });
      ok("cyber: en el lanzamiento, en efectivo se cobra el envío", efectivo.body.ok && !/Envío gratis/.test(efectivo.body.mensaje), efectivo.body.mensaje);
    });
    await conHora("2026-11-05T10:00:00", async () => {
      const despues = await ice(4);
      ok("cyber: cuando termina vuelven la lista y los combos de siempre", despues.body.ok && /\$98\.000/.test(despues.body.mensaje) && !/Envío gratis/.test(despues.body.mensaje), despues.body.mensaje);
      const estado = await llamar(api.agentEstadoOperativo);
      ok("cyber: terminada, el estado no trae campaña ni Mystery Box", estado.body.campania === null && !estado.body.plantillas.MYSTERY_BOX, estado.body.campania);
    });
    op.campania.activa = false;
    await conHora("2026-11-02T10:00:00", async () => {
      const apagada = await ice(4);
      ok("cyber: apagada a mano no aplica aunque esté en fecha", apagada.body.ok && /\$98\.000/.test(apagada.body.mensaje), apagada.body.mensaje);
    });
    store["settings/operativo"] = antes;
  }

  // ── tarifa fija del Flash (Lucio, 18/11): precio por tramo de distancia, sin cotización del depósito ──
  {
    const op = store["settings/operativo"];
    const antes = structuredClone(op);
    op.tarifaFlash = { activa: true, tramosTexto: "Hasta 3 km: $3.000\nde 3 a 10 km: $8.000" };
    const cotizar = (direccion) => llamar(api.agentCrearCotizacionUber, { method: "POST", body: { idConversacion: "901", telefonoCliente: "5491100009999", direccion } });
    const cerca = await cotizar("Cabildo 2000, Belgrano");
    ok("flash fijo: cerca del depósito sale el primer tramo, al instante", cerca.body.ok && cerca.body.montoUber === 3000 && cerca.body.tarifaFija && !cerca.body.avisarAlEquipo, cerca.body);
    ok("flash fijo: no crea una cotización para el depósito", !Object.keys(store).some((k) => k.startsWith("cotizaciones_uber/") && store[k].telefonoCliente === "5491100009999"), Object.keys(store).filter((k) => k.startsWith("cotizaciones_uber/")));
    const lejos = await cotizar("Mozart 3000, Villa Lugano");
    ok("flash fijo: más lejos que el último tramo no hay Flash y se ofrece correo", lejos.body.ok && lejos.body.sinCobertura && /hasta 10 km/.test(lejos.body.mensaje) && /correo/.test(lejos.body.mensaje), lejos.body);
    const sinDir = await cotizar("");
    ok("flash fijo: sin dirección la pide", sinDir.body.ok === false && /dirección/.test(sinDir.body.error), sinDir.body);
    const r = await resumen({ tipoEnvio: "uber", medioPago: "transferencia", direccion: { texto: "Cabildo 2000, Belgrano" }, telefono: "+5491100009999" });
    ok("flash fijo: el resumen cobra el tramo sin cotización previa", r.body.ok && /Envío: \$3\.000/.test(r.body.mensaje), r.body.mensaje || r.body);
    const rLejos = await resumen({ tipoEnvio: "uber", medioPago: "transferencia", direccion: { texto: "Mozart 3000, Villa Lugano" }, telefono: "+5491100009999" });
    ok("flash fijo: el resumen de una dirección lejana no se arma", rLejos.status === 400 && /correo/.test(rLejos.body.error), rLejos.body);
    const estado = await llamar(api.agentEstadoOperativo);
    ok("flash fijo: el estado del día lo trae y las formas de entrega lo dicen", estado.body.tarifaFlash?.hastaKm === 10 && /Precio según la distancia, desde \$3\.000 \(hasta 10 km\)/.test(estado.body.plantillas.FORMAS_DE_ENTREGA), estado.body.tarifaFlash);
    op.tarifaFlash.activa = false;
    const apagada = await cotizar("Cabildo 2000, Belgrano");
    ok("flash fijo: apagada, vuelve la cotización del depósito", apagada.body.ok && apagada.body.creada && apagada.body.avisarAlEquipo, apagada.body);
    for (const k of Object.keys(store)) if (k.startsWith("cotizaciones_uber/") && store[k].telefonoCliente === "5491100009999") delete store[k];
    store["settings/operativo"] = antes;
  }

  // ── retiro en persona (Lucio, 16/11): solo los teléfonos que el depósito carga en /operativo ──
  {
    const op = store["settings/operativo"];
    const antes = structuredClone(op);
    op.retiroPermitidoTexto = "11 5869 6086 Uma\n+54 9 11 2592-0325 Lukita";
    const retiro = (extra = {}) => resumen({ tipoEnvio: "retiro", direccion: undefined, medioPago: "efectivo", retiroCuando: "mañana a la tarde", items: [{ producto: "Ice King", variante: "Peach", cantidad: 1 }], ...extra });
    const r = await retiro();
    ok("retiro: un cliente de la lista arma el resumen sin dirección ni envío", r.body.ok && /Retiro en persona/.test(r.body.mensaje) && /Pasa a retirar: mañana a la tarde/.test(r.body.mensaje) && !/Envío:/.test(r.body.mensaje), r.body);
    const otro = await retiro({ telefono: "+5491100001111" });
    ok("retiro: un cliente que no está en la lista no puede", otro.status === 400 && /no puede retirar/.test(otro.body.error), otro.body);
    const cargado = await pedido({ tipoEnvio: "retiro", direccion: undefined, medioPago: "efectivo", retiroCuando: "el martes", idMensajeOrigen: "retiro-1", items: [{ producto: "Ice King", variante: "Peach", cantidad: 1 }] });
    const p = store[`pedidos/${cargado.body.pedidoId}`];
    ok("retiro: se carga en la columna Retiro, sin tanda ni repartidor", cargado.body.ok && p.tipoEnvio === "retiro" && p.retiroCuando === "el martes" && !p.fechaSalida && !p.repartidor && p.valorEnvio === 0, p);
    delete store[`pedidos/${cargado.body.pedidoId}`];
    const conLista = await llamar(api.agentEstadoOperativo, { query: { telefono: "5491125920325" } });
    const sinLista = await llamar(api.agentEstadoOperativo, { query: { telefono: "5491100001111" } });
    ok("retiro: el estado del día dice si el cliente puede retirar", conLista.body.puedeRetirar === true && sinLista.body.puedeRetirar === false, { con: conLista.body.puedeRetirar, sin: sinLista.body.puedeRetirar });
    store["settings/operativo"] = antes;
  }

  // ── envío gratis del panel (Lucio, 12/11): interruptor en /operativo, solo moto en CABA, desde un monto ──
  {
    const op = store["settings/operativo"];
    const antes = structuredClone(op);
    const ice = (cantidad, extra = {}) => resumen({ items: [{ producto: "Ice King", variante: "Peach", cantidad }], ...extra });
    op.envioGratis = { activo: true, desde: 100000 };
    const cinco = await ice(5);
    ok("envío gratis: desde $100.000 en CABA el envío no se cobra", cinco.body.ok && /🎁 Envío gratis \(compra desde \$100\.000 en CABA\)/.test(cinco.body.mensaje) && cinco.body.total === 124000, cinco.body.mensaje);
    const tres = await ice(3);
    ok("envío gratis: con menos del monto el envío se cobra", tres.body.ok && !/Envío gratis/.test(tres.body.mensaje) && tres.body.total > 75000, tres.body.mensaje);
    const olivos = await ice(5, { direccion: { texto: "Maipú 1000, Olivos" } });
    ok("envío gratis: fuera de CABA el envío se cobra", olivos.body.ok && !/Envío gratis/.test(olivos.body.mensaje) && olivos.body.total > 124000, olivos.body.mensaje);
    const envio = await llamar(api.agentCotizarEnvio, { query: { direccion: "Cabildo 2000, Belgrano" } });
    ok("envío gratis: cotizar el envío avisa desde cuánto, sin campaña ni Mystery Box", envio.body.envioGratis?.desde === 100000 && envio.body.envioGratis.campania === null && envio.body.envioGratis.conMysteryBox === false, envio.body);
    const estado = await llamar(api.agentEstadoOperativo);
    ok("envío gratis: el estado del día lo trae y las formas de entrega lo dicen", estado.body.envioGratis?.desde === 100000 && /Envío gratis en CABA con compras desde \$100\.000/.test(estado.body.plantillas.FORMAS_DE_ENTREGA), estado.body.envioGratis);
    op.envioGratis.activo = false;
    const apagado = await ice(5);
    ok("envío gratis: apagado en el panel se cobra siempre", apagado.body.ok && !/Envío gratis/.test(apagado.body.mensaje) && apagado.body.total > 124000, apagado.body.mensaje);
    const estadoApagado = await llamar(api.agentEstadoOperativo);
    ok("envío gratis: apagado, el estado no lo trae ni las formas de entrega", estadoApagado.body.envioGratis === null && !/Envío gratis/.test(estadoApagado.body.plantillas.FORMAS_DE_ENTREGA), estadoApagado.body.envioGratis);
    const envioApagado = await llamar(api.agentCotizarEnvio, { query: { direccion: "Cabildo 2000, Belgrano" } });
    ok("envío gratis: apagado, cotizar el envío no lo menciona", !envioApagado.body.envioGratis, envioApagado.body);
    store["settings/operativo"] = antes;
  }

  // ── información de productos de la web (028import.com) ──
  {
    const web = require("../web");
    const ld = (producto) => `<html><script type="application/ld+json">{"@type":"Store"}</script><script type="application/ld+json">${JSON.stringify(producto)}</script></html>`;
    const limpia = web.limpiarDescripcion("🆕 FUME PRO 30K\n\n💨 Hasta 30.000 puffs\n💰 1x $25.000\n🔥 2x $50.000 $44.000\n━━━━━━\n🚀 028 IMPORT — IMPORTADOR DIRECTO");
    ok("web: la descripción queda sin precios ni promociones", limpia === "🆕 FUME PRO 30K\n\n💨 Hasta 30.000 puffs", limpia);
    const peach = { "@type": "Product", name: "PEACH", brand: { name: "ELFBAR ICE KING" },
      description: "PEACH 🍑\n\nDurazno puro y dulce.\n\n⚙️ Especificaciones\n\n40.000 puffs\nNicotina: 5% (50 mg/ml)\nBatería: 850 mAh recargable\n\n🎯 Para quién es Para el que le gustan las frutas." };
    const p = web.extraerProducto(ld(peach), "https://028import.com/producto/elfbar-ice-king-peach");
    ok("web: lee modelo, sabor y descripción del JSON-LD", p.modelo === "ELFBAR ICE KING" && p.sabor === "PEACH" && /Durazno puro/.test(p.descripcion), p);
    ok("web: una página sin producto no trae nada", web.extraerProducto("<html>nada</html>", "x") === null);
    const info = web.infoWebDe([p], "Elfbar Ice King 40K", ["Peach (9)"]);
    ok("web: el modelo del panel coincide con el de la web y trae sus especificaciones", /40.000 puffs/.test(info.modelo) && /850 mAh/.test(info.modelo) && !/Durazno/.test(info.modelo), info);
    ok("web: trae el perfil del sabor que preguntó", info.sabores?.[0]?.sabor === "PEACH" && /Durazno puro/.test(info.sabores[0].descripcion), info);
    ok("web: no mezcla modelos con una sola palabra en común", web.infoWebDe([{ ...p, modelo: "ELFBAR" }], "Elfbar Ice King 40K") === null && web.infoWebDe([p], "Elfbar Sweet King 40K") === null);

    paginasWeb["https://028import.com/sitemap.xml"] = "<urlset><url><loc>https://028import.com/</loc></url><url><loc>https://028import.com/producto/elfbar-ice-king-peach</loc></url><url><loc>https://028import.com/producto/rota</loc></url></urlset>";
    paginasWeb["https://028import.com/producto/elfbar-ice-king-peach"] = ld(peach);
    const act = await llamar(api.agentActualizarInfoWeb, { method: "POST", body: {} });
    ok("web: actualiza leyendo el sitemap y salteando las páginas que fallan", act.body.ok && act.body.productos === 1 && act.body.paginas === 2 && store["settings/infoWeb"].productos[0].sabor === "PEACH", act.body);
    const busqueda = await llamar(api.agentBuscarCatalogo, { query: { consulta: "ice king peach" } });
    const ice = busqueda.body.resultados.find((x) => /ice king/i.test(x.nombre));
    ok("web: buscar_catalogo suma la info de la web al modelo", ice?.infoWeb && /850 mAh/.test(ice.infoWeb.modelo), busqueda.body);
    delete paginasWeb["https://028import.com/producto/elfbar-ice-king-peach"];
    paginasWeb["https://028import.com/sitemap.xml"] = "<urlset></urlset>";
    const vacia = await llamar(api.agentActualizarInfoWeb, { method: "POST", body: {} });
    ok("web: si no lee ningún producto, no pisa lo que había", vacia.status === 500 && store["settings/infoWeb"].productos.length === 1, vacia.body);
    delete store["settings/infoWeb"];
  }

  // ── comprobante ──
  {
    const r = await llamar(api.serveComprobante, { query: {} });
    ok("serveComprobante: sin pedido -> 404", r.status === 404, r.body);
  }

  // ── comprobantes sueltos: se guardan todos, se cargue o no el pedido ──
  {
    const guardar = (body) => llamar(api.agentGuardarComprobante, { method: "POST", body: { telefono: "+5492235861032", cliente: "Celina", idConversacion: 201, idMensaje: 9, ...body } });
    const foto = await guardar({ url: "https://chatwoot/foto-vape.jpg", lectura: { esComprobante: false } });
    ok("suelto: una foto que no es comprobante no se guarda", foto.body.ok && foto.body.guardado === false, foto.body);
    // Lectura real (22/10): el CVU quedó leído con un cero menos, pero el destinatario es Tame Lake.
    const celina = { esComprobante: true, edicionDetectada: false, monto: "$65.990", numeroOperacion: "185563329942", titular: "Celina Luque Peluffo",
      destinatario: "Tame Lake 358 Sa", cbuCvu: "000051040000000001348", alias: "No aplica", cuit: "" };
    const r = await guardar({ url: "https://chatwoot/x.jpg", lectura: celina });
    const doc = store[`comprobantes/${r.body.id}`];
    ok("suelto: guarda el comprobante con sus datos", r.body.guardado && doc.comprobante.numero === "185563329942" && doc.comprobante.monto === 65990 && doc.comprobante.nombre === "Celina Luque Peluffo" && doc.telefono === "5492235861032" && doc.pedidoId === null, doc);
    ok("suelto: reconoce la cuenta aunque el CVU se haya leído mal", doc.cuentaCobro === "alias3", doc.cuentaCobro);
    // Lucio, 27/11: solo valen las cuentas cargadas, por CBU/CVU o alias. Mismo nombre en otra cuenta (Belo) no.
    const belo = await guardar({ url: "https://chatwoot/belo.jpg", idMensaje: 20, lectura: { esComprobante: true, monto: "$48.990", numeroOperacion: "191976372290", titular: "Ramiro Valentin Santibanez", destinatario: "Lucio Felix Bunge", cbuCvu: "0000139300000018485648", cuit: "20-48459795-3" } });
    ok("comprobantes: «Lucio Felix Bunge» en Belo (otro CBU) no es del negocio", belo.body.guardado && belo.body.cuentaDelNegocio === false && store[`comprobantes/${belo.body.id}`].cuentaCobro === null, belo.body);
    const pepito = await guardar({ url: "https://chatwoot/naranja.jpg", idMensaje: 21, lectura: { esComprobante: true, monto: "$21.000", numeroOperacion: "190867720517", titular: "Benjamin Espindola", destinatario: "Agustina Ortiz Lanus", cbuCvu: "4530000800013199821352", cuit: "27-25251342-1" } });
    ok("comprobantes: una transferencia a un tercero no es del negocio", pepito.body.cuentaDelNegocio === false, pepito.body);
    const porAlias = await guardar({ url: "https://chatwoot/alias.jpg", idMensaje: 22, lectura: { esComprobante: true, monto: "$30.000", numeroOperacion: "600700800900", titular: "Juan Perez", destinatario: "LUCIO FELIX BUNGE", alias: "028IMPORT.GL" } });
    ok("comprobantes: con el alias del negocio (aunque no se lea el CBU) es del negocio", store[`comprobantes/${porAlias.body.id}`].cuentaCobro === "alias1", porAlias.body);
    const soloNombre = await guardar({ url: "https://chatwoot/solo-nombre.jpg", idMensaje: 23, lectura: { esComprobante: true, monto: "$30.000", numeroOperacion: "600700800901", titular: "Juan Perez", destinatario: "Lucio Felix Bunge" } });
    const dSolo = store[`comprobantes/${soloNombre.body.id}`];
    ok("comprobantes: solo con el nombre no alcanza (no se ve a qué cuenta fue)", dSolo.cuentaCobro === null && dSolo.destinoSinDatos === true, dSolo);
    const unDigito = await guardar({ url: "https://chatwoot/un-digito.jpg", idMensaje: 24, lectura: { esComprobante: true, monto: "$30.000", numeroOperacion: "600700800902", destinatario: "Marcos Gieco", cbuCvu: "0070181130004057764294" } });
    ok("comprobantes: un dígito mal leído en el CBU sigue siendo la cuenta", store[`comprobantes/${unDigito.body.id}`].cuentaCobro === "alias2", unDigito.body);
    const dosDigitos = await guardar({ url: "https://chatwoot/dos-digitos.jpg", idMensaje: 25, lectura: { esComprobante: true, monto: "$30.000", numeroOperacion: "600700800903", destinatario: "Marcos Gieco", cbuCvu: "0070181130004057764211" } });
    const mascara = await guardar({ url: "https://chatwoot/mascara.jpg", idMensaje: 26, lectura: { esComprobante: true, monto: "$30.000", numeroOperacion: "600700800904", destinatario: "Lucio Felix Bunge", cbuCvu: "CBU ****2980" } });
    ok("comprobantes: CBU enmascarado con el mismo final y el titular es la cuenta", store[`comprobantes/${mascara.body.id}`].cuentaCobro === "alias1", mascara.body);
    const mascaraOtra = await guardar({ url: "https://chatwoot/mascara-otra.jpg", idMensaje: 27, lectura: { esComprobante: true, monto: "$30.000", numeroOperacion: "600700800905", destinatario: "Lucio Felix Bunge", cbuCvu: "CVU ****5648" } });
    ok("comprobantes: CBU enmascarado con otro final no es del negocio", store[`comprobantes/${mascaraOtra.body.id}`].cuentaCobro === null && !store[`comprobantes/${mascaraOtra.body.id}`].destinoSinDatos, mascaraOtra.body);
    ok("comprobantes: dos dígitos distintos ya es otra cuenta", store[`comprobantes/${dosDigitos.body.id}`].cuentaCobro === null, dosDigitos.body);
    // Cuenta Recaudadora (21/11): también está a nombre de Lucio; el CVU manda sobre «bunge» del alias 1.
    const recaudadora = await guardar({ url: "https://chatwoot/recaudadora.jpg", idMensaje: 10, lectura: { esComprobante: true, monto: "$40.000", numeroOperacion: "556677889900", titular: "Celina Luque Peluffo", destinatario: "Lucio Bunge", cbuCvu: "0000137902554316992947" } });
    ok("suelto: el CVU de la Cuenta Recaudadora es alias4, no alias1", store[`comprobantes/${recaudadora.body.id}`]?.cuentaCobro === "alias4", recaudadora.body);
    ok("suelto: copia la foto a Storage y la sirve por serveComprobante", doc.comprobanteImagen.url.endsWith("?comprobante=" + r.body.id) && guardadoEnStorage.some((p) => p.includes("sueltos/" + r.body.id + ".jpg")), doc.comprobanteImagen);
    const otra = await guardar({ url: "https://chatwoot/x.jpg", lectura: JSON.stringify(celina) });
    ok("suelto: el mismo comprobante no se guarda dos veces (y acepta la lectura como JSON)", otra.body.reutilizado && otra.body.id === r.body.id, otra.body);
    // El mismo comprobante en otro archivo y otro mensaje: es la misma transferencia, se cuenta el reenvío.
    const antesReenvio = Object.keys(store).filter((k) => k.startsWith("comprobantes/")).length;
    const reenviado = await guardar({ url: "https://chatwoot/x-otra-vez.jpg", idMensaje: 10, lectura: { ...celina, numeroOperacion: "1855-6332-9942" } });
    ok("suelto: la misma transferencia en otro archivo no se guarda de nuevo y cuenta las veces", reenviado.body.reutilizado && reenviado.body.id === r.body.id
      && store[`comprobantes/${r.body.id}`].veces === 2 && Object.keys(store).filter((k) => k.startsWith("comprobantes/")).length === antesReenvio, store[`comprobantes/${r.body.id}`]);
    ok("suelto: un reenvío que todavía no está en un pedido no avisa pedido", !reenviado.body.yaEnPedido, reenviado.body);
    // Victorio (13/11): el pedido ya se cargó con el comprobante; lo borró sin querer y lo mandó de nuevo.
    store[`comprobantes/${r.body.id}`].pedidoId = "bot-victorio";
    const yaUsado = await guardar({ url: "https://chatwoot/x-reenvio-pedido.jpg", idMensaje: 13, lectura: celina });
    ok("suelto: reenviado después de cargar el pedido avisa en qué pedido está", yaUsado.body.reutilizado && yaUsado.body.yaEnPedido === "bot-victorio", yaUsado.body);
    store[`comprobantes/${r.body.id}`].pedidoId = null;
    const otroImporte = await guardar({ url: "https://chatwoot/x-otro-importe.jpg", idMensaje: 11, lectura: { ...celina, monto: "$10.000" } });
    ok("suelto: mismo número con otro importe es otro comprobante", otroImporte.body.guardado && !otroImporte.body.reutilizado && otroImporte.body.id !== r.body.id, otroImporte.body);
    delete store[`comprobantes/${otroImporte.body.id}`];
    const santander = await guardar({ url: "https://chatwoot/santander.pdf", lectura: { esComprobante: true, monto: "$37.990,00", numeroOperacion: "96401936",
      titular: "No especificado directamente como titular", destinatario: "Lucio Felix Bunge", cbuCvu: "0070194130004014092980" } });
    const ds = store["comprobantes/" + santander.body.id];
    ok("suelto: monto con decimales, sin titular y otra cuenta", ds.comprobante.monto === 37990 && ds.comprobante.numero === "96401936" && ds.comprobante.nombre === null && ds.cuentaCobro === "alias1", ds);
    const antesEditado = Object.keys(store).length;
    const editado = await guardar({ url: "https://chatwoot/editado.jpg", lectura: { ...celina, numeroOperacion: "111222333444", edicionDetectada: true } });
    ok("suelto: «parece editado» no frena: se guarda y queda anotado", editado.body.guardado === true && !editado.body.derivar && store["comprobantes/" + editado.body.id].posibleEdicion === true && Object.keys(store).length > antesEditado, editado.body);
    // Buepp (Paula, 2/11): sin número de operación, con fecha y hora. Se identifica por fecha, hora e importe.
    const buepp = { esComprobante: true, monto: "$48.000,00", numeroOperacion: "", fechaHora: "02/11/26 17:50 hs", titular: "Paula Suarez", destinatario: "Bunge Lucio Felix", cbuCvu: "0070194130004014092980", cuit: "20-48459795-3" };
    const sinNro = await guardar({ url: "https://chatwoot/buepp.pdf", lectura: buepp });
    ok("suelto: sin número de operación se guarda con fecha, hora e importe", sinNro.body.guardado && sinNro.body.numero === "SINNRO-021126-1750-48000" && sinNro.body.cuentaDelNegocio, sinNro.body);
    const sinNroOtra = await guardar({ url: "https://chatwoot/buepp-otra-vez.jpg", idMensaje: 12, lectura: buepp });
    ok("suelto: el mismo comprobante sin número mandado de nuevo es el mismo", sinNroOtra.body.reutilizado && sinNroOtra.body.id === sinNro.body.id, sinNroOtra.body);
    // Con el importe y el destino alcanza: sin número ni hora, la transferencia es la del archivo.
    const sinNada = await guardar({ url: "https://chatwoot/sin-nada.jpg", lectura: { ...buepp, fechaHora: "02/11/26" } });
    ok("suelto: sin número ni hora se guarda igual, identificado por el archivo", sinNada.body.guardado && /^SINNRO-\d+$/.test(sinNada.body.numero)
      && store[`comprobantes/${sinNada.body.id}`].comprobante.numero === sinNada.body.numero, sinNada.body);
    delete store[`comprobantes/${sinNada.body.id}`];
    delete store[`comprobantes/${sinNro.body.id}`];
    // Estudio GPS (3/11): Gemini leyó un número corto («8801»). No identifica la transferencia: se usan fecha, hora e importe.
    const corto = await guardar({ url: "https://chatwoot/gps.jpg", lectura: { esComprobante: true, monto: "$ 71.800", numeroOperacion: "8801", fechaHora: "03/11/2026 - 14:46 h",
      titular: "SITNISKY MATIAS AGUSTIN", destinatario: "Bunge Lucio Felix", cbuCvu: "0070194130004014092980", cuit: "20484597953" } });
    ok("suelto: número de operación corto se guarda con fecha, hora e importe", corto.body.guardado && corto.body.numero === "SINNRO-031126-1446-71800" && corto.body.cuentaDelNegocio
      && /Número de operación: 8801/.test(store[`comprobantes/${corto.body.id}`].descripcion), corto.body);
    delete store[`comprobantes/${corto.body.id}`];
    // Macarena (4/11): Mercado Pago lista «Origen y destino» juntos y la lectura invirtió los roles (Bunge como titular).
    const invertido = await guardar({ url: "https://chatwoot/maca.jpg", lectura: { esComprobante: true, monto: "50.000", numeroOperacion: "187702585028", fechaHora: "04/noviembre/2026 a las 10:38",
      titular: "Lucio Felix Bunge", destinatario: "Macarena Katerina Martinez", cbuCvu: "0000003100052295155598", cuit: "27-42796817-6",
      cuentasVisibles: "0000003100052295155598, 0070194130004014092980" } });
    const dInv = store[`comprobantes/${invertido.body.id}`];
    ok("suelto: con los roles invertidos igual reconoce la cuenta del negocio y quién pagó", invertido.body.guardado && invertido.body.cuentaDelNegocio
      && dInv.cuentaCobro === "alias1" && dInv.comprobante.nombre === "Macarena Katerina Martinez", dInv);
    delete store[`comprobantes/${invertido.body.id}`];
    const incompleto = await guardar({ url: "https://chatwoot/borroso.jpg", lectura: { esComprobante: true, monto: "", numeroOperacion: "" } });
    ok("suelto: sin importe ni número no se guarda", incompleto.body.guardado === false && incompleto.body.motivo === "lectura_incompleta", incompleto.body);
    // Llega mientras atiende el equipo: se guarda (para el panel y la financiera) marcado conEquipo.
    const conEquipo = await guardar({ url: "https://chatwoot/con-equipo.jpg", conEquipo: true, lectura: { ...celina, numeroOperacion: "555000111222" } });
    ok("suelto: con el equipo atendiendo se guarda marcado", conEquipo.body.guardado && store["comprobantes/" + conEquipo.body.id].conEquipo === true, store["comprobantes/" + conEquipo.body.id]);
    // La charla volvió al bot con el cliente esperando: el mismo comprobante llega sin el equipo y se desmarca.
    await guardar({ url: "https://chatwoot/con-equipo.jpg", lectura: { ...celina, numeroOperacion: "555000111222" } });
    ok("suelto: si vuelve al bot sin respuesta del equipo, se desmarca", store["comprobantes/" + conEquipo.body.id].conEquipo === false, store["comprobantes/" + conEquipo.body.id]);
    delete store["comprobantes/" + conEquipo.body.id];
    const sirve = await llamar(api.serveComprobante, { query: { comprobante: "no-existe" } });
    ok("serveComprobante: suelto inexistente -> 404", sirve.status === 404, sirve.body);
  }

  // Reglas nuevas: pagos, mayorista, tandas elegidas y modificacion atomica.
  await conHora("2026-10-06T09:00:00", async () => {
    for (const k of Object.keys(store)) if (k.startsWith("pedidos/")) delete store[k];
    store["settings/operativo"] = { ...LISTAS, aliasActivo: "alias1", limitePorTanda: 10,
      preciosMayoristaTexto: "LISTA MAYORISTA\nELFBAR ICE KING\n10x → 14 USD c/u\n20x → 13 USD c/u\n50x → 12 USD c/u\n100x → 11,5 USD c/u\n⸻\nELFBAR DUKE 35K\n10x → 14 USD c/u\n20x → 13 USD c/u\n⸻\nDINNER LADY GALAXY 60K — PRE PAGO\n5x → 15 USD c/u\n10x → 14 USD c/u", dolarMayorista: 1500,
      combosBateriasTexto: "Combo capsula y bateria", combosBateriasTitulo: "Combos" };
    const selection = { fecha: "2026-10-06", tandaId: "segunda", hora: "18:30" };
    const r = await pedido({ medioPago: "al recibir", comprobanteUrl: undefined, salidaSeleccionada: selection });
    const guardado = store[`pedidos/${r.body.pedidoId}`];
    ok("tandas: guarda segunda elegida, fecha y hora en detalle", r.body.ok && guardado.fechaSalida === selection.fecha && guardado.tandaSalida === "segunda" && guardado.horaSalida === "18:30" && /06\/10, a las 18:30/.test(guardado.mensaje), r.body);
    ok("tandas: segunda se asigna al reparto moto2", guardado.repartidor === "moto2", guardado.repartidor);
    guardado.estado = "armado";
    store["recorridos/activo"] = { estado: "en_calle",salidaEn:new Date().toISOString() };
    store["recorridos/activo_moto2"] = { estado: "preparando",salidaEn:new Date().toISOString() };
    const primeraEnCalle = await llamar(api.agentEstadoOperativo, { query: { telefono: "5491158696086" } });
    ok("estado: primera moto en calle no despacha pedidos de segunda", !primeraEnCalle.body.pedidoActual.puedeAfirmarEnCamino, primeraEnCalle.body.pedidoActual);
    store["recorridos/activo_moto2"].estado = "en_calle";
    const segundaEnCalle = await llamar(api.agentEstadoOperativo, { query: { telefono: "5491158696086" } });
    ok("estado: segunda en calle informa solo su recorrido", segundaEnCalle.body.pedidoActual.puedeAfirmarEnCamino, segundaEnCalle.body.pedidoActual);
    guardado.estado = "pendiente";
    const sinEleccion = await pedido({ medioPago: "al recibir", salidaSeleccionada: undefined });
    ok("tandas: exige elegir antes de cargar moto", sinEleccion.status === 400 && sinEleccion.body.opcionesMoto?.length, sinEleccion.body);
    const invalida = await pedido({ salidaSeleccionada: { fecha: "2026-02-30", tandaId: "primera" } });
    ok("tandas: rechaza fechas inexistentes", invalida.status === 400, invalida.body);
    const pasada = await conHora("2026-10-06T15:30:00", () => pedido({ salidaSeleccionada: { fecha: "2026-10-06", tandaId: "primera" } }));
    ok("tandas: exacta hora no permite cargar primera", pasada.status === 400, pasada.body);
    const manana = await pedido({ medioPago: "al recibir", salidaSeleccionada: { fecha: "2026-10-07", tandaId: "primera" } });
    ok("tandas: cliente puede elegir manana aun con salidas hoy", manana.body.ok && /07\/10, a las 15:30/.test(manana.body.mensaje), manana.body);
    const movidaPanel = await llamar(api.agentEstadoOperativo);
    ok("panel: combos y baterias disponibles como plantilla", movidaPanel.body.plantillas.COMBOS_BATERIAS === "Combo capsula y bateria", movidaPanel.body);
    ok("panel: entrega informa dos horarios actualizados", /15:30 y 18:30/.test(movidaPanel.body.plantillas.FORMAS_DE_ENTREGA), movidaPanel.body.plantillas.FORMAS_DE_ENTREGA);

    // Salida extra (Lucio, 20/11): se prende y se apaga en /operativo y va con la moto de la noche.
    const op = store["settings/operativo"];
    const salidasAntes = op.salidasMoto;
    op.salidasMoto = { primera: "15:30", segunda: "18:30" };
    op.salidaExtraMoto = { activa: true, hora: "20:00" };
    const conExtra = await llamar(api.agentEstadoOperativo);
    ok("extra: entrega informa tres salidas", /Tres salidas: 15:30, 18:30 y 20:00/.test(conExtra.body.plantillas.FORMAS_DE_ENTREGA), conExtra.body.plantillas.FORMAS_DE_ENTREGA);
    ok("extra: se ofrece la tercera de hoy", conExtra.body.opcionesMoto.some((o) => o.fecha === "2026-10-06" && o.tandaId === "tercera" && o.hora === "20:00"), conExtra.body.opcionesMoto);
    const enExtra = await pedido({ idConversacion: "870", idMensajeOrigen: "8701", medioPago: "al recibir", salidaSeleccionada: { fecha: "2026-10-06", tandaId: "tercera", hora: "20:00" } });
    const extraGuardado = enExtra.body.pedidoId && store[`pedidos/${enExtra.body.pedidoId}`];
    ok("extra: se carga en la tercera con la moto de la noche", enExtra.body.ok && extraGuardado.tandaSalida === "tercera" && extraGuardado.horaSalida === "20:00" && extraGuardado.repartidor === "moto3", enExtra.body);
    if (enExtra.body.pedidoId) delete store[`pedidos/${enExtra.body.pedidoId}`];
    op.salidaExtraMoto = { activa: true, hora: "18:00" };
    const antesDeLaSegunda = await llamar(api.agentEstadoOperativo);
    ok("extra: si no queda después de la segunda no se ofrece ni se anuncia", !antesDeLaSegunda.body.opcionesMoto.some((o) => o.tandaId === "tercera") && /Dos salidas: 15:30 y 18:30/.test(antesDeLaSegunda.body.plantillas.FORMAS_DE_ENTREGA), antesDeLaSegunda.body);
    op.salidaExtraMoto = { activa: true, hora: "21:00" };
    const despuesDelCorte = await llamar(api.agentEstadoOperativo);
    ok("extra: después de las 20:00 no se ofrece", !despuesDelCorte.body.opcionesMoto.some((o) => o.tandaId === "tercera"), despuesDelCorte.body.opcionesMoto);
    op.salidaExtraMoto = { activa: false, hora: "20:00" };
    const apagada = await llamar(api.agentEstadoOperativo);
    ok("extra: apagada no se ofrece", !apagada.body.opcionesMoto.some((o) => o.tandaId === "tercera") && /Dos salidas/.test(apagada.body.plantillas.FORMAS_DE_ENTREGA), apagada.body);
    const sinExtra = await pedido({ idConversacion: "871", idMensajeOrigen: "8711", medioPago: "al recibir", salidaSeleccionada: { fecha: "2026-10-06", tandaId: "tercera", hora: "20:00" } });
    ok("extra: apagada no deja cargar la tercera", sinExtra.status === 400, sinExtra.body);
    delete op.salidaExtraMoto;
    op.salidasMoto = salidasAntes;

    for (const delta of [-5001, -5000, 0, 5000, 5001]) {
      const pago = await pedido({ comprobante: { numero: `delta-${delta}`, monto: 29000 + delta } });
      const esperado = delta < -5000 ? "pide lo que falta" : delta > 5000 ? "carga y anota lo de más" : "acepta";
      ok(`pagos: diferencia ${delta} ${esperado}`, !pago.body.derivar && (delta < -5000 ? pago.status === 400 && pago.body.requierePago && pago.body.faltante === -delta && /faltan \$5\.001/.test(pago.body.error)
        : delta > 5000 ? pago.body.ok && store[`pedidos/${pago.body.pedidoId}`].pagoDeMas === delta && pago.body.pagoDeMas === delta : pago.body.ok && !pago.body.pagoDeMas), pago.body);
    }
    {
      // Pagó en dos transferencias: con la primera sola falta plata; cuando llega la segunda, el sistema
      // toma las dos de la charla, las suma y carga el pedido.
      const uno = "https://chatwoot/parte-1.jpg", dos = "https://chatwoot/parte-2.jpg";
      const guardado = (url, numero, monto, cuentaCobro) => { store["comprobantes/cw-" + hashCorto(url)] = { telefono: "5491158696086", cuentaCobro, comprobante: { numero, monto }, urlFuente: url, createdAt: LLEGO_RECIEN, pedidoId: null }; };
      guardado(uno, "parte-1001", 20000, "alias3");
      const falta = await pedido({ comprobanteUrl: undefined, idMensajeOrigen: "partes-1" });
      ok("dos transferencias: con una sola pide lo que falta", falta.status === 400 && falta.body.requierePago && falta.body.faltante === 9000 && !falta.body.derivar, falta.body);
      guardado(dos, "parte-1002", 9000, "alias1");
      const juntas = await pedido({ comprobanteUrl: undefined, idMensajeOrigen: "partes-2" });
      const p = store[`pedidos/${juntas.body.pedidoId}`];
      ok("dos transferencias: se suman y quedan las dos en el pedido", juntas.body.ok && p.montoPagado === 29000 && p.comprobantesAdicionales.length === 1 && p.comprobantesAdicionales[0].numero === "parte-1002"
        && store["comprobantes/cw-" + hashCorto(uno)].pedidoId === juntas.body.pedidoId && store["comprobantes/cw-" + hashCorto(dos)].pedidoId === juntas.body.pedidoId, { body: juntas.body, p });
      guardado("https://chatwoot/ajeno.jpg", "ajeno-55501", 29000, null);
      const ajena = await pedido({ comprobanteUrl: undefined, idMensajeOrigen: "partes-3" });
      ok("comprobante a otra cuenta: no se cuenta y se le explica al cliente", !ajena.body.ok && ajena.body.requiereComprobante && /no va a ninguna cuenta del negocio/.test(ajena.body.error), ajena.body);
      guardado("https://chatwoot/bueno.jpg", "bueno-55502", 29000, "alias2");
      const conAjena = await pedido({ comprobanteUrl: undefined, idMensajeOrigen: "partes-4" });
      ok("comprobante bueno después de uno ajeno: carga y avisa que el ajeno no contó", conAjena.body.ok && /cuenta que no es del negocio/.test(conAjena.body.nota), conAjena.body);
      delete store["comprobantes/cw-" + hashCorto("https://chatwoot/ajeno.jpg")];
      // Un comprobante sin usar de antes del último pedido, o de antes de que empezara esta compra, es de
      // otra compra: no paga esta.
      store["comprobantes/cw-viejo"] = { telefono: "5491158696086", cuentaCobro: "alias3", comprobante: { numero: "viejo-66601", monto: 29000 }, urlFuente: "https://chatwoot/viejo.jpg", createdAt: "2026-01-01T12:00:00.000Z", pedidoId: null };
      const viejo = await pedido({ comprobanteUrl: undefined, idMensajeOrigen: "partes-5" });
      ok("comprobante de una compra anterior: no paga esta", !viejo.body.ok && /falta el comprobante/.test(viejo.body.error), viejo.body);
      store["comprobantes/cw-viejo"].createdAt = "2998-12-31T00:00:00.000Z";
      const antesDeLaCompra = await pedido({ comprobanteUrl: undefined, idMensajeOrigen: "partes-6", desdeCompra: LLEGO_RECIEN });
      ok("comprobante de antes de que empezara la compra: no paga esta", !antesDeLaCompra.body.ok && /falta el comprobante/.test(antesDeLaCompra.body.error), antesDeLaCompra.body);
      delete store["comprobantes/cw-viejo"];
      // Lucía (conv. 2651, 19/11): transfirió y mandó el comprobante 37 segundos antes de que el bot empezara la
      // ficha. Quedaba afuera y el bot le pidió que lo reenviara dos veces. Hasta 30 minutos antes cuenta.
      store["comprobantes/cw-lucia"] = { telefono: "5491158696086", cuentaCobro: "alias3", comprobante: { numero: "189435275157", monto: 29000 }, urlFuente: "https://chatwoot/lucia.jpg", createdAt: "2998-12-31T23:59:23.000Z", pedidoId: null };
      const lucia = await pedido({ comprobanteUrl: undefined, idMensajeOrigen: "partes-lucia", desdeCompra: LLEGO_RECIEN });
      ok("comprobante de segundos antes de la ficha: paga esta compra", lucia.body.ok && store["comprobantes/cw-lucia"].pedidoId === lucia.body.pedidoId, lucia.body);
      // Reenviado: cuenta desde el último envío, aunque la primera vez haya llegado mucho antes.
      store["comprobantes/cw-reenviado"] = { telefono: "5491158696086", cuentaCobro: "alias3", comprobante: { numero: "reenviado-88801", monto: 29000 }, urlFuente: "https://chatwoot/reenviado.jpg",
        createdAt: "2998-12-31T20:00:00.000Z", ultimoEnvio: "2999-01-01T00:00:05.000Z", pedidoId: null };
      const reenviado = await pedido({ comprobanteUrl: undefined, idMensajeOrigen: "partes-reenviado", desdeCompra: LLEGO_RECIEN });
      ok("comprobante reenviado: cuenta desde que lo volvió a mandar", reenviado.body.ok && store["comprobantes/cw-reenviado"].pedidoId === reenviado.body.pedidoId, reenviado.body);
      // Uno que llegó mientras atendía el equipo: ese pedido lo carga el equipo a mano, el bot no lo usa.
      store["comprobantes/cw-equipo"] = { telefono: "5491158696086", cuentaCobro: "alias3", comprobante: { numero: "equipo-77701", monto: 29000 }, urlFuente: "https://chatwoot/equipo.jpg", createdAt: LLEGO_RECIEN, conEquipo: true, pedidoId: null };
      const delEquipo = await pedido({ comprobanteUrl: undefined, idMensajeOrigen: "partes-7" });
      ok("comprobante que llegó con el equipo atendiendo: el bot no lo usa", !delEquipo.body.ok && /falta el comprobante/.test(delEquipo.body.error), delEquipo.body);
      delete store["comprobantes/cw-equipo"];
    }
    for (const cantidad of [0, -1, 1.5, "abc"]) {
      const inv = await resumen({ items: [{ producto: "Elfbar Ice King", cantidad }] });
      ok(`cantidad invalida ${cantidad} no se registra`, inv.status === 400, inv.body);
    }
    // El precio mayorista sale de las cantidades: el agente no lo pide (antes, si se olvidaba de marcarlo,
    // 10 EB Create salían a precio de lista).
    for (const [cantidad, unidad] of [[10, 14], [20, 13], [50, 12], [100, 11.5], [101, 11.5]]) {
      const cot = await resumen({ tipoEnvio: "correo", datosCorreo: { aSucursal: true }, items: [{ producto: "Elfbar Ice King", cantidad }] });
      ok(`mayorista: ${cantidad} usa USD ${unidad} solo por la cantidad, sin derivar por volumen`, cot.body.ok && cot.body.total === cantidad * unidad * 1500 && cot.body.mensaje.includes(`USD ${unidad} c/u`), cot.body);
    }
    const mezclado = await resumen({ tipoEnvio: "correo", datosCorreo: { aSucursal: true }, items: [{ producto: "Elfbar Ice King", cantidad: 5, variante: "Peach" }, { producto: "Elfbar Ice King", cantidad: 5, variante: "Miami Mint" }] });
    ok("mayorista: agrega sabores del mismo modelo para el tramo", mezclado.body.total === 210000, mezclado.body);
    const menor = await resumen({ items: [{ producto: "Elfbar Ice King", cantidad: 9 }] });
    ok("mayorista: con 9 va a precio de lista", menor.body.ok && !/USD/.test(menor.body.mensaje), menor.body);
    const efectivo = await resumen({ medioPago: "efectivo", items: [{ producto: "Elfbar Ice King", cantidad: 10 }, { producto: "Elfbar TE 30K", cantidad: 1 }] });
    ok("mayorista mixto: el modelo que llega a 10 va mayorista, el otro a lista y el descuento por efectivo es solo del otro",
      efectivo.body.ok && /10x Elfbar Ice King: \$210\.000 \(mayorista USD 14 c\/u\)/.test(efectivo.body.mensaje) && /1x Elfbar TE 30K: \$23\.000$/m.test(efectivo.body.mensaje)
        && /Descuento por efectivo: -\$1\.500/.test(efectivo.body.mensaje), efectivo.body);
    const cotizado = await llamar(api.agentCotizarProductos, { method: "POST", body: { items: [{ producto: "Elfbar Ice King", cantidad: 10 }] } });
    ok("cotizar: 10 unidades cotiza mayorista sin que lo pida el agente", cotizado.body.ok && cotizado.body.mayorista && cotizado.body.totalProductos === 210000, cotizado.body);
    const prePago = await resumen({ medioPago: "al recibir", items: [{ producto: "Dinner Lady Galaxy", cantidad: 10 }] });
    ok("mayorista: respeta pre pago de lista", prePago.status === 400 && /pre pago/.test(prePago.body.error), prePago.body);
    const correo = await pedido({ tipoEnvio: "correo", direccion: "Cordoba 1500, Rosario", datosCorreo: { aSucursal: true, dni: "30111222", localidad: "Rosario", cp: "2000" }, items: [{ producto: "Elfbar Ice King", cantidad: 10 }], comprobante: { numero: "wholesale-1", monto: 210000 } });
    const pc = store[`pedidos/${correo.body.pedidoId}`];
    ok("mayorista correo: entrega Via Cargo, traslado interno moto primera", correo.body.ok && pc.mayorista === true && pc.tipoEnvio === "moto" && pc.entregaCliente === "correo" && pc.despachoInterno === "moto_a_via_cargo" && pc.tandaSalida === "primera" && pc.fechaSalida === "2026-10-06" && pc.total === 210000 && /No es la entrega al cliente/.test(pc.mensaje), correo.body);
    delete store["settings/operativo"].dolarMayorista;
    const usd = await resumen({ items: [{ producto: "Elfbar Ice King", cantidad: 10 }] });
    ok("mayorista: sin dolar solo cotiza USD, no inventa pesos", usd.body.necesitaTipoCambio && usd.body.subtotalUSD === 140 && usd.body.total === undefined, usd.body);
    const sinDolar = await pedido({ items: [{ producto: "Elfbar Ice King", cantidad: 10 }] });
    ok("mayorista: sin dolar no carga ni cobra", sinDolar.status === 400 && /dolar/.test(sinDolar.body.error), sinDolar.body);
    store["settings/operativo"].dolarMayorista = 1500;
    {
      // Un modelo que está en stock y en la mayorista pero todavía no en la lista de precios (uno nuevo).
      const op = store["settings/operativo"];
      const antes = { stock: op.stockNicotinaTexto, mayor: op.preciosMayoristaTexto };
      op.stockNicotinaTexto = "STOCK\n\n⸻\n\n🆕🔥 IGNITE V500 50K\n\nMango Passion Fruit 🥭🌴 (12)\n\n⸻\n\n👑 ELFBAR ICE KING 40K\n\nPeach 🍑 (30)";
      op.preciosMayoristaTexto = antes.mayor + "\n⸻\n🆕🔥 *IGNITE V500 — NUEVO*\n• 10x → 16 USD c/u";
      const busca = await llamar(api.agentBuscarCatalogo, { query: { consulta: "Ignite Mango Passion Fruit", sinPrecios: "true" } });
      const v500 = busca.body.resultados.find((x) => x.nombre === "IGNITE V500 50K");
      ok("catálogo: un modelo en stock sin precio por unidad se encuentra y avisa", v500 && v500.sinPrecioPorUnidad && /producto_sin_precio/.test(v500.aviso) && v500.saboresQueCoinciden?.[0] === "Mango Passion Fruit (12)", busca.body);
      const uno = await resumen({ items: [{ producto: "IGNITE V500 50K", variante: "Mango Passion Fruit", cantidad: 1 }] });
      ok("sin precio por unidad: 1 no se cotiza y pide derivar", uno.status === 400 && /no tiene precio por unidad/.test(uno.body.error) && /producto_sin_precio/.test(uno.body.error), uno.body);
      const diez = await resumen({ items: [{ producto: "IGNITE V500 50K", variante: "Mango Passion Fruit", cantidad: 10 }] });
      ok("sin precio por unidad: desde 10 va mayorista", diez.body.ok && /10x IGNITE V500 50K - Mango Passion Fruit: \$240\.000 \(mayorista USD 16 c\/u\)/.test(diez.body.mensaje), diez.body);
      op.stockNicotinaTexto = antes.stock;
      op.preciosMayoristaTexto = antes.mayor;
    }

    const modificar = (body) => llamar(api.agentPedido, { method: "POST", body: { pedidoId: r.body.pedidoId, telefono: "5491158696086", idConversacion: "777", idMensajeOrigen: "mod-1", ...body } });
    const count = () => Object.keys(store).filter((k) => k.startsWith("pedidos/")).length;
    const antes = count();
    const vista = await modificar({ preview: true, direccion: { texto: "Florida 500, San Nicolás", referencias: "guardia" } });
    ok("modificacion preview: no toca deposito", vista.body.ok && store[`pedidos/${r.body.pedidoId}`].direccion.texto === guardado.direccion.texto, vista.body);
    const editado = await modificar({ direccion: { texto: "Florida 500, San Nicolás", referencias: "guardia" } });
    const pe = store[`pedidos/${r.body.pedidoId}`];
    ok("modifica mismo pedido sin duplicar ni cambiar tanda", editado.body.ok && editado.body.modificado && count() === antes && pe.direccion.texto === "Florida 500, San Nicolás" && pe.tandaSalida === "segunda" && pe.createdAt === guardado.createdAt, editado.body);
    const repetido = await modificar({ direccion: "Florida 500, San Nicolás" });
    ok("modificacion repetida es idempotente", repetido.body.reutilizado && count() === antes, repetido.body);
    const otro = await modificar({ telefono: "5491100000000", idMensajeOrigen: "mod-2" });
    ok("no modifica pedidos de otro telefono", otro.status === 403 && count() === antes, otro.body);
    store["settings/operativo"].stockNicotinaTexto = "STOCK\nIGNITE V400\nPeach (1)";
    const ref = await modificar({ direccion: { referencias: "Timbre 5" }, idMensajeOrigen: "mod-ref" });
    ok("solo referencia conserva direccion y permite producto sin stock actual", ref.body.ok && store[`pedidos/${r.body.pedidoId}`].direccion.texto === "Florida 500, San Nicolás" && store[`pedidos/${r.body.pedidoId}`].direccion.referencias === "Timbre 5", ref.body);
    delete store["settings/operativo"].stockNicotinaTexto;
    const agregar = await modificar({ idMensajeOrigen: "mod-3", items: [{ producto: "Elfbar Ice King", cantidad: 2, variante: "Peach" }] });
    ok("agrega productos al mismo pedido al recibir", agregar.body.ok && count() === antes && store[`pedidos/${r.body.pedidoId}`].items[0].cantidad === 2, agregar.body);
    setAntesTransaccion(() => { store[`pedidos/${r.body.pedidoId}`].estado = "armado"; });
    const carrera = await modificar({ idMensajeOrigen: "mod-4", direccion: "Cabildo 2000, Belgrano" });
    ok("si el depósito arma durante el cambio, no lo pisa", carrera.status === 409 && store[`pedidos/${r.body.pedidoId}`].direccion.texto !== "Cabildo 2000, Belgrano" && count() === antes, carrera.body);
    // Regla de Lucio (18/11): sin pagar se cambia aunque esté armado; vuelve a pendiente y se avisa al equipo.
    const armado = await modificar({ idMensajeOrigen: "mod-5", items: [{ producto: "Elfbar Ice King", cantidad: 3, variante: "Peach" }] });
    const pa = store[`pedidos/${r.body.pedidoId}`];
    ok("armado sin pagar: el bot lo cambia, vuelve a pendiente y avisa al equipo", armado.body.ok && armado.body.cambiadoTrasArmado && armado.body.avisarAlEquipo && pa.estado === "pendiente" && pa.cambiadoTrasArmado && pa.items[0].cantidad === 3 && count() === antes, armado.body);
    const pagado = await pedido({ comprobante: { numero: "pago-base", monto: 29000 } });
    const cambios = { pedidoId: pagado.body.pedidoId, telefono: "5491158696086", items: [{ producto: "Elfbar Ice King", cantidad: 2, variante: "Peach" }] };
    // Pagado sin armar (Melia, conv. 3058): el bot lo cambia; si sube el total, primero transfiere la diferencia.
    const vistaPagado = await llamar(api.agentPedido, { method: "POST", body: { ...cambios, preview: true } });
    ok("pagado sin armar: muestra el cambio y cuánto falta transferir", vistaPagado.body.ok && vistaPagado.body.saldoPendiente > 0 && /transferir la diferencia/.test(vistaPagado.body.nota || ""), vistaPagado.body);
    const sinDiferencia = await llamar(api.agentPedido, { method: "POST", body: { ...cambios, idMensajeOrigen: "pa-0" } });
    ok("pagado sin armar: sin el pago de la diferencia no lo aplica", sinDiferencia.status === 400 && sinDiferencia.body.requierePago && /modificar_pedido/.test(sinDiferencia.body.error) && store[`pedidos/${pagado.body.pedidoId}`].items[0].cantidad === 1, sinDiferencia.body);
    const pp = store[`pedidos/${pagado.body.pedidoId}`];
    const conDiferencia = await pedido({ pedidoId: pagado.body.pedidoId, idMensajeOrigen: "pa-1", items: [{ producto: "Elfbar Ice King", cantidad: 2, variante: "Peach" }], salidaSeleccionada: { fecha: pp.fechaSalida, tandaId: pp.tandaSalida, hora: pp.horaSalida } });
    ok("pagado sin armar: con la diferencia transferida lo cambia", conDiferencia.body.ok && store[`pedidos/${pagado.body.pedidoId}`].items[0].cantidad === 2, conDiferencia.body);
    store[`pedidos/${pagado.body.pedidoId}`].estado = "armado";
    const pagadoArmado = await llamar(api.agentPedido, { method: "POST", body: { ...cambios, items: [{ producto: "Elfbar Ice King", cantidad: 3, variante: "Peach" }], idMensajeOrigen: "pa-2" } });
    ok("pagado y armado: deriva y no lo toca", pagadoArmado.status === 409 && pagadoArmado.body.motivo === "cambio_de_pedido_pagado" && store[`pedidos/${pagado.body.pedidoId}`].estado === "armado" && store[`pedidos/${pagado.body.pedidoId}`].items[0].cantidad === 2, pagadoArmado.body);
    // Sin stock (Marcos 27/11): con el faltante marcado, el bot cambia el producto aunque esté armado y pagado.
    const ssp = store[`pedidos/${pagado.body.pedidoId}`];
    ssp.sinStock = { faltantes: [{ producto: ssp.items[0].producto, variante: ssp.items[0].variante, cantidad: 2 }], nota: "", marcadoEn: new Date().toISOString() };
    ssp.avisoSinStock = "enviado";
    const masCaro = await llamar(api.agentPedido, { method: "POST", body: { ...cambios, items: [{ producto: "Elfbar Ice King", cantidad: 4, variante: "Peach" }], idMensajeOrigen: "ss-caro" } });
    ok("sin stock pagado y armado: si el nuevo cuesta más, pide la diferencia y no lo toca", !masCaro.body.ok && masCaro.body.requierePago && store[`pedidos/${pagado.body.pedidoId}`].items[0].cantidad === 2 && !store[`pedidos/${pagado.body.pedidoId}`].sinStock.resueltoEn, masCaro.body);
    const cambiado = await llamar(api.agentPedido, { method: "POST", body: { ...cambios, items: [{ producto: "Ignite V400", cantidad: 1, variante: "Peach" }], idMensajeOrigen: "ss-cambio" } });
    const ssc = store[`pedidos/${pagado.body.pedidoId}`];
    ok("sin stock pagado y armado: el bot cambia el producto y el faltante queda resuelto", cambiado.body.ok && /Ignite/i.test(ssc.items[0].producto) && ssc.sinStock.resueltoEn && ssc.sinStock.resueltoPor === "bot" && ssc.comprobante, cambiado.body);
    ssc.estado = "armado";
    const despues = await llamar(api.agentPedido, { method: "POST", body: { ...cambios, idMensajeOrigen: "ss-despues" } });
    ok("sin stock resuelto: armado y pagado vuelve a derivar", despues.status === 409 && despues.body.motivo === "cambio_de_pedido_pagado", despues.body);

    for (const k of Object.keys(store)) if (k.startsWith("pedidos/")) delete store[k];
    store["settings/operativo"].limitePorTanda = 1;
    const primera = { fecha: "2026-10-06", tandaId: "primera", hora: "15:30" };
    const concurrentes = await Promise.all([pedido({ idConversacion: "800", idMensajeOrigen: "8001", medioPago: "al recibir", salidaSeleccionada: primera }), pedido({ idConversacion: "801", idMensajeOrigen: "8002", medioPago: "al recibir", salidaSeleccionada: primera })]);
    ok("cupo: dos altas concurrentes no sobrellenan la tanda", concurrentes.filter((x) => x.body.ok).length === 1 && count() === 1, concurrentes);
    const e = await llamar(api.agentEstadoOperativo);
    ok("cupo: primera llena ofrece segunda del mismo dia", e.body.opcionesMoto[0].tandaId === "segunda", e.body.opcionesMoto[0]);
    const inicial = concurrentes.find((x) => x.body.ok);
    const retry = await conHora("2026-10-06T20:30:00", () => pedido({ idConversacion: "800", idMensajeOrigen: "8001", medioPago: "al recibir", salidaSeleccionada: primera }));
    ok("reintento despues de salida devuelve pedido existente", retry.body.reutilizado && retry.body.pedidoId === inicial.body.pedidoId && count() === 1, retry.body);
  });

  // El comprobante suelto de https://chatwoot/x.jpg quedó vinculado al pedido que se cargó con esa URL.
  {
    const url = "https://chatwoot/para-vincular.jpg";
    const datos = { telefono: "+5492235861032", idConversacion: "201", idMensajeOrigen: "vincular-1", comprobanteUrl: url };
    const previo = await resumen(datos);
    await llamar(api.agentGuardarComprobante, { method: "POST", body: { url, telefono: datos.telefono, idConversacion: "201", idMensaje: "vincular-0",
      lectura: { esComprobante: true, monto: previo.body.total, numeroOperacion: "777000111", destinatario: "Tame Lake S.A.", cbuCvu: "0000510400000000001348" } } });
    const cargado = await pedido(datos);
    const suelto = Object.values(store).find((v) => v.urlFuente === url);
    ok("suelto: crear_pedido lo vincula al pedido", cargado.body.ok && suelto?.pedidoId === cargado.body.pedidoId, { cargado: cargado.body, suelto });
    // El cliente vuelve a mandar la misma transferencia (otra captura) para otra compra.
    store["comprobantes/cw-" + hashCorto(url + "?otra")] = { ...suelto, urlFuente: url + "?otra", createdAt: LLEGO_RECIEN, pedidoId: null };
    const otraVez = await pedido({ ...datos, comprobanteUrl: undefined, idMensajeOrigen: "vincular-2" });
    ok("suelto: el mismo comprobante no paga un segundo pedido (y lo pide sin derivar)", !otraVez.body.ok && !otraVez.body.derivar && otraVez.body.requiereComprobante && /ya se usó/.test(otraVez.body.error), otraVez.body);
    delete store["comprobantes/cw-" + hashCorto(url + "?otra")];
    const ajeno = await pedido({ ...datos, comprobanteUrl: undefined, telefono: "+5491100000001", idMensajeOrigen: "vincular-3" });
    ok("suelto: el comprobante de otro cliente no sirve", !ajeno.body.ok && /comprobante/.test(ajeno.body.error), ajeno.body);
  }



  await conHora("2026-10-23T13:00:00",async()=>{
    store["settings/operativo"]={...LISTAS,aliasActivo:"alias3",limitePorTanda:100};
    const tel="5491199998101",conv="qa-rodolfo",dir="Cabildo 2000, Belgrano";
    store['cotizaciones_uber/historica-rodolfo']={telefonoCliente:tel,idConversacion:conv,direccion:dir,createdAt:'2026-10-15T18:00:00Z',resueltoEn:'2026-10-15T18:05:00Z',estado:'procesado',montoUber:10000};
    const estado=await llamar(api.agentEstadoOperativo,{query:{telefono:tel}});ok('Rodolfo: cotización de ocho días no aparece como compra actual',!estado.body.cotizacionUber,estado.body);
    const nueva=await llamar(api.agentCrearCotizacionUber,{method:'POST',body:{telefonoCliente:tel,idConversacion:conv,direccion:dir}});
    ok('Rodolfo: primera cotización nueva no dice que transcurrieron 45 minutos',nueva.body.creada&&!nueva.body.recotizacionPorVencimiento,nueva.body);
    const cotKey='cotizaciones_uber/'+nueva.body.id;store[cotKey]={...store[cotKey],createdAt:'2026-10-23T15:59:00Z',estado:'cotizado',montoUber:10000,resueltoEn:new Date().toISOString()};
    const p=await pedido({telefono:tel,idConversacion:conv,idMensajeOrigen:'confirmo-moto',cliente:'QA Rodolfo',medioPago:'efectivo',direccion:{texto:dir},salidaSeleccionada:{fecha:'2026-10-23',tandaId:'primera',hora:'15:30'}});
    ok('Rodolfo: moto confirmada cancela cotización que estaba pendiente',p.body.ok&&store[cotKey].canceladaEn&&store[cotKey].canceladaPorPedidoId===p.body.pedidoId,store[cotKey]);
    const ref='pedidos/'+p.body.pedidoId;store[ref].estado='armado';store[ref].fechaSalida='2026-10-23';store[ref].horaSalida='13:30';
    const cambio=()=>llamar(api.agentPedido,{method:'POST',body:{pedidoId:p.body.pedidoId,telefono:tel,preview:true,direccion:{texto:'Florida 500, San Nicolás'}}});
    const antes=await cambio();ok('Armado sin pagar antes de salida: el bot muestra el cambio',antes.body.ok&&!antes.body.derivar&&store[ref].estado==='armado',antes.body);
    await conHora('2026-10-23T13:30:00',async()=>{const limite=await cambio();ok('Armado a la hora exacta de salida: no modifica ni deriva',limite.body.bloqueadoSalida&&limite.body.derivar===false,limite.body);const e=await llamar(api.agentEstadoOperativo,{query:{telefono:tel}});ok('Estado real comunica que el cambio ya está cerrado',e.body.pedidoActual.cambio.bloqueadoSalida,e.body.pedidoActual);});
    const url='https://chatwoot/solo-alias.jpg';const c=await llamar(api.agentGuardarComprobante,{method:'POST',body:{url,telefono:tel,idConversacion:conv,idMensaje:'alias-solo',lectura:{esComprobante:true,monto:'$35.200',numeroOperacion:'90008101',alias:'028import.gl'}}});ok('Comprobante: reconoce una cuenta válida por el alias visible',c.body.guardado&&Object.values(store).some(x=>x.idMensaje==='alias-solo'&&x.cuentaCobro==='alias1'),c.body);
    const pagoTel='5491199998102',pagoConv='qa-efectivo-uber';
    const cash=await pedido({telefono:pagoTel,idConversacion:pagoConv,idMensajeOrigen:'cash',cliente:'QA',medioPago:'efectivo',direccion:{texto:dir},salidaSeleccionada:{fecha:'2026-10-23',tandaId:'segunda',hora:'18:30'}});
    store['cotizaciones_uber/nueva-cambio-uber']={telefonoCliente:pagoTel,idConversacion:pagoConv,direccion:dir,createdAt:new Date(Date.now()+1000).toISOString(),resueltoEn:new Date().toISOString(),estado:'cotizado',montoUber:10000};
    const prep=await llamar(api.agentPedido,{method:'POST',body:{telefono:pagoTel,pedidoId:cash.body.pedidoId,preview:true,tipoEnvio:'uber',medioPago:'transferencia'}});
    ok('Moto efectivo a Uber: no descuenta dinero que no fue pagado',prep.body.ok&&prep.body.saldoPendiente===prep.body.total,prep.body);
    const sinPago=await llamar(api.agentPedido,{method:'POST',body:{telefono:pagoTel,pedidoId:cash.body.pedidoId,tipoEnvio:'uber',medioPago:'transferencia'}});
    ok('Moto efectivo a Uber: sin comprobante no cambia ni confirma pago',!sinPago.body.ok&&store['pedidos/'+cash.body.pedidoId].tipoEnvio==='moto',sinPago.body);
    // Cancelar (regla de Lucio, 4/11 y 18/11): sin pagar y sin armar se cancela; pagado no se cancela y sus cambios los hace el equipo; armado lo ve el equipo.
    const cancelar=(pedidoId,telefono,extra={})=>llamar(api.agentCancelarPedido,{method:'POST',body:{pedidoId,telefono,...extra}});
    const otro=await cancelar(cash.body.pedidoId,'5491100000000');ok('Cancelar: no cancela el pedido de otro teléfono',otro.status===404&&store['pedidos/'+cash.body.pedidoId].estado==='pendiente',otro.body);
    const ver=await cancelar(cash.body.pedidoId,pagoTel,{soloVer:true});ok('Cancelar: soloVer no toca el pedido',ver.body.cancelable&&store['pedidos/'+cash.body.pedidoId].estado==='pendiente',ver.body);
    const can=await cancelar(cash.body.pedidoId,pagoTel);const pc2=store['pedidos/'+cash.body.pedidoId];
    ok('Cancelar: sin pagar y pendiente se cancela como en el panel',can.body.cancelado&&pc2.estado==='cancelado'&&pc2.canceladoAt&&/cliente/.test(pc2.motivoCancelacion),pc2);
    const armadoNoPago=await cancelar(p.body.pedidoId,tel);ok('Cancelar: armado no lo cancela el bot, lo deriva',armadoNoPago.status===409&&armadoNoPago.body.derivar&&store[ref].estado==='armado',armadoNoPago.body);
    store['pedidos/pagado-cancelar']={telefono:pagoTel,estado:'pendiente',montoPagado:30000,comprobante:{numero:'111222333',monto:30000},origen:'bot_n8n'};
    const pag=await cancelar('pagado-cancelar',pagoTel);ok('Cancelar: pagado no se cancela; un cambio lo hace el bot si no está armado',pag.status===409&&pag.body.motivo==='pagado'&&pag.body.cambiarConModificar&&/modificar_pedido/.test(pag.body.error)&&/cambio_de_pedido_pagado/.test(pag.body.error)&&store['pedidos/pagado-cancelar'].estado==='pendiente',pag.body);
    delete store['pedidos/pagado-cancelar'];
    const fox=await llamar(api.agentBuscarCatalogo,{query:{consulta:'EarPods Foxconn'}});ok('Apple: Foxconn se informa sin certificar original Apple',fox.body.resultados.some(x=>/Foxconn según/.test(x.autenticidadDeclarada)&&/no equivale/.test(x.autenticidadDeclarada)),fox.body);
    const sinOrigen=await llamar(api.agentBuscarCatalogo,{query:{consulta:'AirPods Pro'}});ok('Apple: no inventa el origen de un producto sin ficha',sinOrigen.body.resultados.some(x=>/no especificada/.test(x.autenticidadDeclarada)),sinOrigen.body);
    const original=await llamar(api.agentBuscarCatalogo,{query:{consulta:'Adaptador 20W Original Apple'}});ok('Apple: distingue el original declarado en el catálogo',original.body.resultados.some(x=>/^original según/.test(x.autenticidadDeclarada)),original.body);
    store['settings/operativo'].informacionProductosTexto='Modelo confirmado: adaptador 20W original sellado';const fichas=await llamar(api.agentBuscarCatalogo,{query:{consulta:'adaptador'}});ok('Productos: devuelve fichas verificadas cargadas por el equipo',fichas.body.informacionAdicionalProductos===store['settings/operativo'].informacionProductosTexto,fichas.body);
    const gracias=await llamar(api.agentEstadoOperativo);ok('Reclamos: las 48 horas no generan rechazo absoluto de garantías',!/no podremos gestionar reclamos|no realizamos devoluciones/i.test(gracias.body.plantillas.GRACIAS)&&/equipo revisa/.test(gracias.body.plantillas.GRACIAS),gracias.body.plantillas.GRACIAS);
  });
  await conHora('2026-10-25T10:00:00',async()=>{
    const op={...LISTAS,limitePorTanda:100};store['settings/operativo']=op;
    for(const k of Object.keys(store))if(k.startsWith('pedidos/')&&store[k].estado==='pendiente')store[k].estado='entregado';
    const e=()=>llamar(api.agentEstadoOperativo);
    const normal=await e();ok('Domingo sin excepción conserva 17:00',normal.body.salidaUber.hora==='17:00',normal.body.salidaUber);
    op.horariosUberPorFecha={'2026-10-25':{desde:'13:30',hasta:'18:00'}};const configurado=await e();ok('Domingo configurable por fecha desde 13:30',configurado.body.salidaUber.fecha==='2026-10-25'&&configurado.body.salidaUber.hora==='13:30',configurado.body.salidaUber);
    op.horariosUberPorFecha['2026-10-25'].cerrado=true;const cerrado=await e();ok('Domingo sin Uber ofrece próxima fecha válida',cerrado.body.salidaUber.fecha==='2026-10-26'&&cerrado.body.salidaUber.hora==='13:30',cerrado.body.salidaUber);
    op.horariosUberPorFecha['2026-10-25']={desde:'13:30',hasta:'16:00'};
    await conHora('2026-10-25T16:01:00',async()=>{const fin=await e();ok('Respeta cierre especial del domingo',fin.body.salidaUber.fecha==='2026-10-26',fin.body.salidaUber);});
    await conHora('2026-10-28T10:00:00',async()=>{const mier=await e();ok('Miércoles vuelve a 13:30',mier.body.salidaUber.hora==='13:30',mier.body.salidaUber);});
  });

  // ── Combos y promo del fin de semana (listas reales del 20/11). «PRECIO COMBO: $70.000» y «Precio actualizado:
  // $67.000» son el precio del producto de arriba, no productos: antes el combo con Cápsula 028 se cobraba como la
  // batería sola ($40.000) y el de Jeeter como la cápsula sola ($50.000). ──
  {
    const combos = "🔋 *LISTA PRECIOS BATERÍAS THC + COMBOS*\n\n━━━━━━━━━━━━━━━\n\n⚡ *BATERÍA PEN GENÉRICA 350 mAh*\n\n🔋 Capacidad de batería: 350 mAh  \n🔌 Compatible con cápsulas rosca 510  \n💎 Diseño premium y recargable\n\n💰 1x *$40.000*\n\n━━━━━━━━━━━━━━━\n\n🔥 *COMBO BATERÍA + CÁPSULA 028 1ML*\n\n🔝🦾 Batería 350 mAh + Cápsula 028 1ML\n\n💰 Precio regular: ~$85.000~  \n🔥 *PRECIO COMBO: $70.000*\n\n🎁 *¡AHORRÁS $15.000!*\n\n━━━━━━━━━━━━━━━\n\n💎 *COMBO BATERÍA + CÁPSULA JEETER 1ML*\n\n🚀 Batería 350 mAh + Cápsula Jeeter 1ML\n\n💰 Precio regular: ~$90.000~  \n🔥 *PRECIO COMBO: $75.000*\n\n🎁 *¡AHORRÁS $15.000!*\n\n━━━━━━━━━━━━━━━\n\n🔋 *Batería recargable + Cápsula 1ML*\n\n📦 *DISPONIBLES EN 028 IMPORT*";
    const thc = "💰 LISTA PRECIOS THC - CLIENTES\n\n━━━━━━━━━━━━━━━\n\n💨 CÁPSULAS THC\n\n🔝🦾 CÁPSULAS 028 1ML — PREMIUM\n\n💰 1x $40.000\n💰 2x $38.000 c/u\n🚀 5x ~$225.000~ $200.000\n\n💎 CÁPSULAS JEETER 1ML\n\n💰 1x $50.000\n🔥 2x ~$100.000~ $90.000\n🚀 5x ~$250.000~ $212.500";
    const ofertas = "📦 028 IMPORT — PRECIOS DEL FIN DE SEMANA\n\n📅 Válidos únicamente este fin de semana.\n\n🔝🦾 CÁPSULAS 028 1ML — PREMIUM\n\n💰 1x $40.000\n💰 2x $38.000 c/u\n\n🔋 BATERÍA + CÁPSULA 028 1ML\n\nPrecio anterior: ~$75.000~\nPrecio actualizado: $67.000\n\n━━━━━━━━━━━━━━━\n\n📦 028 IMPORT — INFORMACIÓN DE PRECIOS";
    const cotizar = async (producto, cantidad, conOfertas = true) => {
      store["settings/operativo"] = { ...LISTAS, preciosThcTexto: thc, combosBateriasTexto: combos, ofertasTexto: conOfertas ? ofertas : "", limitePorTanda: 100 };
      const r = await llamar(api.agentCotizarProductos, { method: "POST", body: { items: [{ producto, cantidad }], medioPago: "transferencia" } });
      return r.body.ok ? r.body.subtotal : r.body.error;
    };
    for (const [producto, cantidad, conOfertas, esperado, nombre] of [
      ["COMBO BATERÍA + CÁPSULA 028 1ML", 1, false, 70000, "combo 028: el PRECIO COMBO es el del combo"],
      ["COMBO BATERÍA + CÁPSULA JEETER 1ML", 1, false, 75000, "combo Jeeter: el PRECIO COMBO es el del combo"],
      ["BATERÍA PEN GENÉRICA 350 mAh", 1, false, 40000, "la batería sola sigue a su precio"],
      ["COMBO BATERÍA + CÁPSULA 028 1ML", 1, true, 67000, "combo 028 con la promo del fin de semana"],
      ["COMBO BATERÍA + CÁPSULA JEETER 1ML", 1, true, 75000, "la promo del combo 028 no le cae al de Jeeter"],
      ["CÁPSULAS JEETER 1ML", 2, true, 90000, "la promo de Cápsulas 028 no le cae a Jeeter"],
      ["CÁPSULAS 028 1ML PREMIUM", 2, true, 76000, "promo 2x $38.000 c/u"],
      ["CÁPSULAS 028 1ML PREMIUM", 3, true, 114000, "3 a $38.000 c/u"],
      ["CÁPSULAS 028 1ML PREMIUM", 5, true, 190000, "5 a $38.000: la promo es mejor que el 5x de la lista"],
    ]) {
      const r = await cotizar(producto, cantidad, conOfertas);
      ok(`promos: ${nombre} (${cantidad}x = ${esperado})`, r === esperado, r);
    }
  }

  // ── Memoria del cliente (Lucio, 05/12): la última compra entregada, para no volver a preguntar todo ──
  {
    const tel = "5491177778888";
    const base = { telefono: tel, origen: "bot_n8n", cliente: "Lucía Pérez", tipoEnvio: "moto", medioPago: "transferencia", total: 52000 };
    store["pedidos/mem-vieja"] = { ...base, estado: "finalizado", finalizadoAt: "2026-09-10T20:00:00Z", createdAt: "2026-09-10T15:00:00Z", items: [{ producto: "ELFBAR ICE KING 40K", variante: "Peach", cantidad: 1 }], direccion: { texto: "Florida 500, San Nicolás" } };
    store["pedidos/mem-ultima"] = { ...base, estado: "entregado", entregadoEn: "2026-10-01T20:00:00Z", createdAt: "2026-10-01T15:00:00Z", items: [{ producto: "IGNITE V400 ICE 40K", variante: "Mint", cantidad: 2 }], direccion: { texto: "Cabildo 2000, Belgrano", referencias: "3B" } };
    store["pedidos/mem-cancelada"] = { ...base, estado: "cancelado", canceladoAt: "2026-10-03T15:00:00Z", createdAt: "2026-10-03T15:00:00Z", items: [{ producto: "FUME PRO 30K", cantidad: 5 }], direccion: { texto: "Otra 123" } };
    const e = await conHora("2026-10-06T12:00:00", () => llamar(api.agentEstadoOperativo, { query: { telefono: "+54 9 11 7777-8888" } }));
    const u = e.body.ultimaCompra;
    ok("memoria: trae la última compra entregada (no la cancelada)", u && u.fecha === "01/10/2026" && u.items[0].producto === "IGNITE V400 ICE 40K" && u.items[0].cantidad === 2 && u.compras === 2, u);
    ok("memoria: con dirección, entrega, pago y quién recibe", u && u.direccion.texto === "Cabildo 2000, Belgrano" && u.direccion.referencias === "3B" && u.tipoEnvio === "moto" && u.medioPago === "transferencia" && u.cliente === "Lucía Pérez" && u.haceDias === 5, u);
    const nuevo = await llamar(api.agentEstadoOperativo, { query: { telefono: "5491100001111" } });
    ok("memoria: quien nunca compró no trae nada", nuevo.body.ok && nuevo.body.ultimaCompra === null, nuevo.body.ultimaCompra);
    for (const k of ["mem-vieja", "mem-ultima", "mem-cancelada"]) delete store[`pedidos/${k}`];
  }

  // ── BLACK FRIDAY 028 (27/11): la campaña también reemplaza la lista THC; el pack de 3 se lee aunque diga el precio del 3ro ──
  {
    const blackThc = "🖤 LISTA PRECIOS THC — BLACK FRIDAY 028\n\n━━━━━━━━━━━━━━━\n\n💨 CÁPSULAS THC\n\n🔝🦾 CÁPSULAS 028 1ML — PREMIUM\n\n💰 1x $38.000\n🔥 2x $72.000\n🎯 3x $100.000 (el 3ro a solo 28.000)\n🚀 5x $155.000";
    const cotizar = async (cantidad, hora) => conHora(hora, async () => {
      store["settings/operativo"] = { ...LISTAS, limitePorTanda: 100, campania: { activa: true, nombre: "BLACK FRIDAY 028", inicio: "2026-11-27T00:00", fin: "2026-11-30T23:59", envioGratisDesde: 100000, preciosThcTexto: blackThc } };
      const r = await llamar(api.agentCotizarProductos, { method: "POST", body: { items: [{ producto: "CÁPSULAS 028 1ML PREMIUM", cantidad }], medioPago: "transferencia" } });
      return r.body.ok ? r.body.subtotal : r.body.error;
    });
    ok("black: 3 cápsulas 028 por $100.000 durante la campaña", (await cotizar(3, "2026-11-28T12:00:00")) === 100000);
    ok("black: 5 cápsulas 028 por $155.000", (await cotizar(5, "2026-11-28T12:00:00")) === 155000);
    ok("black: antes de la campaña vale la lista THC de siempre", (await cotizar(1, "2026-11-26T23:00:00")) === 45000);
    // Como la cargó el equipo: «➕ Sumá un 3ro por $20.000» es lo que se suma al 2x, no otro producto.
    const { parsearProductos } = require("../catalogo");
    const v400 = parsearProductos("❄️ *IGNITE V400 ICE 40K*\n1x ~$27.000~ *$24.000*\n2x ~$51.000~ *$46.000*\n➕ Sumá un 3ro por *$20.000*\n🎁 5x ~$129.000~ *$106.000*");
    ok("black: «Sumá un 3ro por» arma el pack de 3 sobre el 2x", v400.length === 1 && JSON.stringify(v400[0].precios) === JSON.stringify({ 1: 24000, 2: 46000, 3: 66000, 5: 106000 }), v400);
    const estado = await conHora("2026-11-27T00:30:00", () => llamar(api.agentEstadoOperativo));
    ok("black: el estado del día manda la lista THC de la campaña", /BLACK FRIDAY 028/.test(estado.body.plantillas.PRECIOS_THC), estado.body.plantillas.PRECIOS_THC);
  }

  // ── Si el cliente no puede transferir a la cuenta activa, el bot le pasa la de respaldo (Lucio, 20/11) ──
  {
    store["settings/operativo"] = { ...LISTAS, aliasActivo: "alias3", limitePorTanda: 100 };
    const conTame = (await llamar(api.agentEstadoOperativo)).body.plantillas;
    ok("alias de respaldo: con Tame Lake activo es el alias 1", /Tame Lake/.test(conTame.ALIAS) && /Lucio Felix Bunge/.test(conTame.ALIAS_RESPALDO) && /028import\.gl/.test(conTame.ALIAS_RESPALDO) && /^dale, probá con esta otra cuenta/.test(conTame.ALIAS_RESPALDO), conTame.ALIAS_RESPALDO);
    store["settings/operativo"].aliasActivo = "alias1";
    const conBunge = (await llamar(api.agentEstadoOperativo)).body.plantillas;
    ok("alias de respaldo: con el alias 1 activo es el 2", /Lucio Felix Bunge/.test(conBunge.ALIAS) && /Marcos Agustin Gieco/.test(conBunge.ALIAS_RESPALDO), conBunge.ALIAS_RESPALDO);
  }

  // ── Reenviar el mismo comprobante anota cuándo lo volvió a mandar (ultimoEnvio): para la compra cuenta desde ahí ──
  {
    const lectura = { esComprobante: true, monto: "$ 51.000", numeroOperacion: "77711122233", destinatario: "Tame Lake 358 Sa", cbuCvu: "0000510400000000001348" };
    const guardar = (url, idMensaje) => llamar(api.agentGuardarComprobante, { method: "POST", body: { url, lectura, telefono: "+5491199998301", idConversacion: "qa-reenvio", idMensaje } });
    const primero = await guardar("https://chatwoot/reenvio-1.jpg", "r1");
    const id = "comprobantes/" + primero.body.id;
    const antes = store[id].ultimoEnvio;
    const segundo = await guardar("https://chatwoot/reenvio-2.jpg", "r2");
    ok("reenvío: es el mismo comprobante y anota el último envío", segundo.body.reutilizado && segundo.body.id === primero.body.id && !antes && !!store[id].ultimoEnvio && store[id].veces === 2, store[id]);
    delete store[id];
  }

  // ── Comprobantes que llegaron durante una pausa (conv. 1545, 19/11): quedan con conEquipo y el bot no los usa.
  // Si nadie del equipo escribió en la pausa, el bot los libera y puede cargar el pedido con ellos. ──
  {
    store["settings/operativo"] = { ...LISTAS, aliasActivo: "alias3", limitePorTanda: 100 };
    const tel = "5491199998201", conv = "qa-pausa", desde = Math.floor(Date.now() / 1000) - 3600;
    const datos = { telefono: tel, idConversacion: conv, idMensajeOrigen: "pausa-1", comprobanteUrl: undefined };
    const previo = await resumen(datos);
    const base = { telefono: tel, idConversacion: conv, cuentaCobro: "alias3", urlFuente: "https://chatwoot/pausa.jpg", pedidoId: null };
    store["comprobantes/cw-pausa"] = { ...base, comprobante: { numero: "55500011", monto: previo.body.total }, createdAt: LLEGO_RECIEN, conEquipo: true };
    store["comprobantes/cw-pausa-otra-conv"] = { ...base, idConversacion: "otra", comprobante: { numero: "55500012", monto: 1000 }, createdAt: LLEGO_RECIEN, conEquipo: true };
    store["comprobantes/cw-pausa-usado"] = { ...base, comprobante: { numero: "55500013", monto: 1000 }, createdAt: LLEGO_RECIEN, conEquipo: true, pedidoId: "otro" };
    store["comprobantes/cw-pausa-viejo"] = { ...base, comprobante: { numero: "55500014", monto: 1000 }, createdAt: "2020-01-01T00:00:00.000Z", conEquipo: true };
    const pausa = (liberar) => llamar(api.agentComprobantesDeLaPausa, { method: "POST", body: { telefono: "+" + tel, idConversacion: conv, desde: String(desde), liberar } });
    const sinCargar = await pedido(datos);
    ok("pausa: un comprobante que llegó con el equipo no carga el pedido", !sinCargar.body.ok && /comprobante/.test(sinCargar.body.error || "") && !store["comprobantes/cw-pausa"].pedidoId, sinCargar.body);
    const mirar = await pausa(false);
    ok("pausa: lista solo los de esta conversación, sin pedido y de la pausa", mirar.body.comprobantes.length === 1 && mirar.body.comprobantes[0].id === "cw-pausa" && mirar.body.comprobantes[0].conEquipo && !mirar.body.comprobantes[0].liberado, mirar.body);
    ok("pausa: sin liberar no toca nada", store["comprobantes/cw-pausa"].conEquipo === true, store["comprobantes/cw-pausa"]);
    const liberados = await pausa(true);
    ok("pausa: con liberar lo desmarca", liberados.body.comprobantes[0].liberado && store["comprobantes/cw-pausa"].conEquipo === false && store["comprobantes/cw-pausa-otra-conv"].conEquipo === true, liberados.body);
    const cargado = await pedido({ ...datos, idMensajeOrigen: "pausa-2" });
    ok("pausa: liberado, el bot carga el pedido con ese pago", cargado.body.ok && store["comprobantes/cw-pausa"].pedidoId === cargado.body.pedidoId, cargado.body);
    const faltaDato = await llamar(api.agentComprobantesDeLaPausa, { method: "POST", body: { telefono: tel, desde: String(desde) } });
    ok("pausa: sin conversación se rechaza", faltaDato.status === 400, faltaDato.body);
    for (const k of ["cw-pausa", "cw-pausa-otra-conv", "cw-pausa-usado", "cw-pausa-viejo"]) delete store["comprobantes/" + k];
  }

  // ── «No hay stock»: el depósito marca el faltante en /pedidos y el bot le avisa al cliente ──
  {
    const op = store["settings/operativo"];
    const stockAntes = op.stockNicotinaTexto;
    op.stockNicotinaTexto = "STOCK\n\n👑 ELFBAR ICE KING\n\nPeach 🍑 (3)\nBlueberry Ice 🫐 (2)\nStrawberry Ice 🍓 (0)";
    const hace = (min) => new Date(Date.now() - min * 60000).toISOString();
    const base = { estado: "pendiente", origen: "bot_n8n", createdAt: hace(20), telefono: "5491100000001", idConversacion: "c-ss", cliente: "Fede Gómez", total: 52000,
      items: [{ producto: "Elfbar Ice King", variante: "Peach", cantidad: 2, importe: 49000 }] };
    const marca = (extra) => ({ sinStock: { faltantes: [{ producto: "Elfbar Ice King", variante: "Peach", cantidad: 2 }], nota: "", marcadoEn: hace(1) }, avisoSinStock: "pendiente", ...extra });
    store["pedidos/ss-1"] = { ...base, ...marca() };
    store["pedidos/ss-pagado"] = { ...base, telefono: "5491100000002", idConversacion: "c-ss2", comprobante: "123", montoPagado: 52000, ...marca() };
    store["pedidos/ss-web"] = { ...base, telefono: null, idConversacion: null, origen: "web", ...marca() };
    store["pedidos/ss-cancelado"] = { ...base, estado: "cancelado", ...marca() };
    store["pedidos/ss-viejo"] = { ...base, ...marca({ sinStock: { faltantes: [{ producto: "Elfbar Ice King", variante: "Peach" }], marcadoEn: hace(60 * 30) } }) };
    store["pedidos/ss-enviado"] = { ...base, ...marca({ avisoSinStock: "enviado" }) };

    const r = await llamar(api.agentAvisosSinStock, { method: "GET" });
    const a = (r.body.avisos || []).find((x) => x.pedidoId === "ss-1");
    ok("sin stock: lista los pendientes con conversación", r.body.ok && r.body.avisos.length === 2 && a && a.idConversacion === "c-ss" && a.faltantes[0].producto === "Elfbar Ice King", r.body);
    const sabores = a?.alternativas?.[0]?.opciones?.[0]?.sabores || [];
    ok("sin stock: ofrece los otros sabores con stock, sin el que falta ni los de (0)", sabores.length === 1 && /Blueberry/.test(sabores[0]), a?.alternativas);
    ok("sin stock: arma un mensaje para el cliente con el stock actualizado", /Fede/.test(a?.mensajeSugerido || "") && /stock actualizado/.test(a.mensajeSugerido) && /Blueberry/.test(a.mensajeSugerido), a?.mensajeSugerido);
    const lista = (a?.stockActual || [])[0];
    ok("sin stock: manda la lista de stock entera, sin el sabor que falta ni los de (0)", lista && lista.lista === "STOCK_NICOTINA" && /ICE KING/.test(lista.texto) && /Blueberry/.test(lista.texto) && !/Peach/.test(lista.texto) && !/Strawberry/.test(lista.texto), a?.stockActual);
    ok("sin stock: sin pagar, si no quiere otro se saca del pedido", /sacá ese producto/.test(a?.siNoQuiereOtro || ""), a?.siNoQuiereOtro);
    ok("sin stock: sin pagar, el bot puede cambiar el pedido", a?.puedeModificar === true && a.pagado === false, a);
    const pagado = r.body.avisos.find((x) => x.pedidoId === "ss-pagado");
    ok("sin stock: pagado, el bot puede cambiar el producto; si no quiere otro, deriva sin ofrecer devolución", pagado && pagado.pagado && pagado.puedeModificar && pagado.cambio.porSinStock && /Derivá/.test(pagado.siNoQuiereOtro) && /no ofrezcas devolución/.test(pagado.siNoQuiereOtro), pagado);
    ok("sin stock: sin WhatsApp queda para el depósito", store["pedidos/ss-web"].avisoSinStock === "sin_whatsapp", store["pedidos/ss-web"]);
    ok("sin stock: cancelado o de hace más de un día no se avisa", store["pedidos/ss-cancelado"].avisoSinStock === "descartado" && store["pedidos/ss-viejo"].avisoSinStock === "descartado");

    const confirmado = await llamar(api.agentAvisosSinStock, { method: "POST", body: { pedidoId: "ss-1", enviadoEn: "2026-11-27T15:00:00.000Z" } });
    ok("sin stock: POST lo marca enviado", confirmado.body.marcado && store["pedidos/ss-1"].avisoSinStock === "enviado" && store["pedidos/ss-1"].sinStock.avisadoEn === "2026-11-27T15:00:00.000Z", store["pedidos/ss-1"]);
    const otraVez = await llamar(api.agentAvisosSinStock, { method: "POST", body: { pedidoId: "ss-1" } });
    ok("sin stock: confirmar dos veces no rompe nada", otraVez.body.ok && !otraVez.body.marcado);
    const sinId = await llamar(api.agentAvisosSinStock, { method: "POST", body: {} });
    ok("sin stock: POST sin pedidoId se rechaza", sinId.status === 400, sinId.body);
    const sinClave = await llamar(api.agentAvisosSinStock, { method: "GET", headers: {} });
    ok("sin stock: sin clave -> 401", sinClave.status === 401);

    const estado = await llamar(api.agentEstadoOperativo, { query: { telefono: "5491100000001" } });
    const actual = estado.body.pedidoActual;
    ok("sin stock: el estado del pedido le cuenta al bot qué falta", actual && actual.sinStock && /Ice King Peach/.test(actual.sinStock.faltantes[0]) && actual.sinStock.avisadoAlCliente === true, actual);

    for (const k of ["ss-1", "ss-pagado", "ss-web", "ss-cancelado", "ss-viejo", "ss-enviado"]) delete store["pedidos/" + k];
    op.stockNicotinaTexto = stockAntes;
  }

  // ── stock público para la web de venta (stockpublico.js) ──
  {
    const op = store["settings/operativo"];
    const antesN = op.stockNicotinaTexto, antesT = op.stockThcTexto;
    op.stockNicotinaTexto = `STOCK ACTUALIZADO VAPES

⸻

👑 ELFBAR ICE KING 40K

Peach 🍑 (3)
Dragon Strawnana 🐉🍓🍌 (0)

⸻

⚡ IGNITE V400

Mango Ice (0)`;
    op.stockThcTexto = `STOCK THC

💎 CÁPSULAS 028 1ML

Gelato 🍦
BH Sativa (2)`;
    const r = await llamar(api.stockPublico, { headers: {} });
    const nic = r.body.listas && r.body.listas.find((l) => l.lista === "Nicotina");
    const ik = nic && nic.modelos.find((m) => /ICE KING/.test(m.modelo));
    const dragon = ik && ik.sabores.find((s) => s.clave === "dragon strawnana");
    ok("stock público: anda sin clave y dice qué sabor está agotado", r.status === 200 && r.body.ok && dragon && dragon.disponible === false && ik.sabores.find((s) => /Peach/.test(s.sabor)).disponible === true, r.body);
    ok("stock público: un modelo con todo en (0) queda no disponible", nic.modelos.find((m) => /IGNITE/.test(m.modelo)).disponible === false, nic);
    const thc = r.body.listas.find((l) => l.lista === "THC");
    ok("stock público: un sabor sin cantidad cuenta como disponible", thc.modelos[0].sabores.find((s) => s.clave === "gelato").disponible === true, thc);
    ok("stock público: no muestra cantidades", !JSON.stringify(r.body).includes("(3)") && !/"cantidad"/.test(JSON.stringify(r.body)), r.body);
    const post = await llamar(api.stockPublico, { method: "POST", headers: {} });
    ok("stock público: solo lectura", post.status === 405, post.body);
    op.stockNicotinaTexto = antesN; op.stockThcTexto = antesT;
  }

  const fallas = resultados.filter((r) => !r.ok);
  for (const r of resultados) console.log(`${r.ok ? "OK  " : "FALLA"} - ${r.nombre}${r.ok ? "" : "\n        " + String(JSON.stringify(r.detalle)).slice(0, 600)}`);
  console.log(`\n${resultados.length - fallas.length}/${resultados.length} pasaron.`);
  process.exit(fallas.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
