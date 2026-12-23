(function (root) {
  'use strict';
  const dia = 86400000;
  const origen = Date.UTC(2026, 5, 29);
  const iso = ms => new Date(ms).toISOString().slice(0, 10);
  function bloque(numero) {
    const inicio = origen + (numero - 325) * 28 * dia;
    return { numero, inicio: iso(inicio), fin: iso(inicio + 27 * dia) };
  }
  function enFecha(fecha) {
    const diferencia = Date.parse(fecha) - origen;
    const numero = 325 + Math.floor(diferencia / (28 * dia));
    const semana = Math.floor((Date.parse(fecha) - Date.parse(bloque(numero).inicio)) / (7 * dia)) + 1;
    return { ...bloque(numero), semana };
  }
  const api = { bloque, enFecha };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BloquesG50 = api;
})(globalThis);
