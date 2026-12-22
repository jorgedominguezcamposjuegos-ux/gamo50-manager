'use strict';
const fs = require('node:fs');
const path = require('node:path');
const destination = path.join(__dirname, 'dist');
fs.mkdirSync(destination, { recursive: true });
const read = file => fs.readFileSync(path.resolve(__dirname, file), 'utf8');
const code = ['../js/reglas-g50.js', '../prototipo-permisos/motor.js', 'tramites.js', '../prototipo-permisos/escenarios.js', 'calendario-granada.js', 'formato-permiso.js', 'adaptador-g50.cjs', 'coordinacion.js', 'almacen-permisos.js', 'repositorio-firestore-rest.js', 'bandeja-real.js', 'produccion.js', 'verano.js', 'backend-verano.gs', 'backend-produccion.gs', 'backend-google.gs', 'backend-firestore.gs'].map(read).join('\n\n');
let html = read('public/index.html');
html = html.replace('<link rel="stylesheet" href="estilos.css">', '<style>' + read('public/estilos.css') + '</style>');
html = html.replace('<script defer src="formulario.js"></script>', '');
html = html.replace('</header>', '<p><a href="<?= formularioUrl ?>?verano=1" target="_top">Vacaciones de verano</a> · <a href="<?= formularioUrl ?>?saldo=1" target="_top">Consultar mis AP y VA de 2027</a></p></header>');
html = html.replace('</body>', '<script>' + read('public/formulario.js') + '</script></body>');
fs.writeFileSync(path.join(destination, 'Code.gs'), code);
fs.writeFileSync(path.join(destination, 'Formulario.html'), html);
let gestion = read('public/gestion.html');
gestion = gestion.replace('<link rel="stylesheet" href="estilos.css">', () => '<style>' + read('public/estilos.css') + '</style>');
gestion = gestion.replace('<script defer src="gestion.js"></script>', '').replace('href="/"', 'href="<?= formularioUrl ?>"');
gestion = gestion.replace('</body>', () => '<script>' + read('public/gestion.js') + '</script></body>');
fs.writeFileSync(path.join(destination, 'Gestion.html'), gestion);
fs.writeFileSync(path.join(destination, 'appsscript.json'), JSON.stringify({ timeZone: 'Europe/Madrid', runtimeVersion: 'V8', exceptionLogging: 'STACKDRIVER', dependencies: { enabledAdvancedServices: [{ userSymbol: 'Drive', version: 'v3', serviceId: 'drive' }] }, oauthScopes: ['https://www.googleapis.com/auth/drive.file', 'https://www.googleapis.com/auth/script.external_request', 'https://www.googleapis.com/auth/script.scriptapp', 'https://www.googleapis.com/auth/script.send_mail', 'https://www.googleapis.com/auth/userinfo.email', 'https://www.googleapis.com/auth/datastore'] }, null, 2) + '\n');
console.log('Paquete preparado solo en local: integracion-permisos/dist.\nNo se ha creado un proyecto de Google, instalado horarios ni enviado correos.');
const limites = read('public/limites.html')
  .replace('<link rel="stylesheet" href="estilos.css">', () => '<style>' + read('public/estilos.css') + '</style>')
  .replace('<script defer src="limites.js"></script>', () => '<script>' + read('public/limites.js') + '</script>');
fs.writeFileSync(path.join(destination, 'Limites.html'), limites);

const verano = read('public/verano.html')
  .replace('<link rel="stylesheet" href="estilos.css">', () => '<style>' + read('public/estilos.css') + '</style>')
  .replace('<script defer src="verano.js"></script>', '')
  .replace('</body>', () => '<script>' + read('public/verano.js') + '</script></body>');
fs.writeFileSync(path.join(destination, 'Verano.html'), verano);
