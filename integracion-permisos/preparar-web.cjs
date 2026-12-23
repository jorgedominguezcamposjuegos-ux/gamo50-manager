'use strict';
// Generación mecánica del paquete compartido servido por la app estática.
const fs = require('node:fs');
const path = require('node:path');
const sources = ['../js/reglas-g50.js', '../prototipo-permisos/motor.js', 'calendario-granada.js', 'formato-permiso.js', 'adaptador-g50.cjs', 'coordinacion.js', 'familiares.js', 'manual-web.js', 'sincronizacion-web.js'];
const code = sources.map(file => fs.readFileSync(path.resolve(__dirname, file), 'utf8')).join('\n\n');
fs.writeFileSync(path.resolve(__dirname, '../js/permisos-compartidos.js'), '/* Generado por integracion-permisos/preparar-web.cjs. Editar las fuentes, no este paquete. */\n' + code);
console.log('Paquete web compartido generado en local. Sin publicación ni conexión adicional.');
