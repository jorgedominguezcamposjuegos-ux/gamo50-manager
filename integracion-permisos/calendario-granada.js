/* Calendario laboral: fuentes oficiales, sin calendario escolar ni festivos ficticios. */
(function (root) {
  'use strict';
  const years = {
    2026: {
      fechas: ['01-01', '01-02', '01-06', '02-28', '04-02', '04-03', '05-01', '06-04', '08-15', '10-12', '11-02', '12-07', '12-08', '12-25'],
      fuentes: ['https://www.juntadeandalucia.es/sites/default/files/inline-files/2026/01/Calendario%20fiestas%20laborales%202026.pdf']
    },
    2027: {
      fechas: ['01-01', '01-06', '03-01', '03-25', '03-26', '05-01', '05-03', '05-27', '08-16', '10-12', '11-01', '12-06', '12-08', '12-25'],
      fuentes: ['https://www.juntadeandalucia.es/boja/2026/84/1', 'https://videoactas.granada.org/pmweb/es/ws/downloadAnnex?fName=Acta_Pleno_Ordinario_de_26_de_junio_de_2026.pdf&videoRelated=video_202606261000000000_FH.mp4'],
      acuerdoLocal: 'Pleno 26/06/2026, punto 9, expediente 2026/19837A, página 43. CSV 16343747155726252254. Cruz 03/05 y Corpus 27/05. Acuerdo municipal; no se afirma publicación posterior en BOJA.'
    }
  };
  function configuracion() {
    return { calendarioAnos: Object.keys(years).map(Number), festivos: Object.entries(years).flatMap(([year, data]) => data.fechas.map(date => `${year}-${date}`)), caducidades: { 2026: '2027-03-03' }, inicioContadores: '2027-01-01' };
  }
  const api = { configuracion, fuentes: () => JSON.parse(JSON.stringify(years)) };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PermisosCalendario = api;
})(typeof globalThis === 'undefined' ? this : globalThis);
