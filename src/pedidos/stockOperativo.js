// Las listas de stock de /operativo (las que leen el bot y la web de venta). La regla vive en un solo
// archivo que comparten la web y el servidor: functions/compartido/stockLista.mjs (ver ahí qué hace cada
// función). El servidor la usa para descontar lo escaneado (functions/stock-escaneo.js).
export * from '../../functions/compartido/stockLista.mjs';
