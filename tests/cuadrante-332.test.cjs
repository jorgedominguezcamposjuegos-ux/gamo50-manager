const test = require('node:test');
const assert = require('node:assert/strict');
const m = require('../cuadrante/cuadrante.js');
const {getComisionEfectivos,getDisponibilidad} = require('../js/validation.js');
const fecha = '2027-01-11';
const persona = {id:'a', nombre:'Ejemplo', so:'51', equipo:'52',chInicial:3};
const c = {fecha_inicio:fecha, fecha_fin:'2027-01-17'};
function preparar(permisos,comision=c) {
  const base={efectivos:[persona],permisos,comisiones_servicio:[comision]};
  const ids=new Set(getComisionEfectivos(base,comision).elegibles.map(p=>p.id));
  return {plantilla:base.efectivos,permisos,asignaciones:[{...comision,ids}]};
}
test('Apertura sin turnos, cierres ni datos de bloques de prueba',()=>{
  assert.throws(()=>m.paraBloque(331));
  assert.deepEqual(m.bloque,{numero:332,inicio:fecha,fin:'2027-02-07'});
  const dias=m.recuperarBloque({'2027-01-04':{turnos:[{}],historial:[]}});
  assert.equal(Object.keys(dias).length,28);
  assert.equal(m.semanas.length,4);
  assert.ok(Object.values(dias).every(d=>!d.cierre&&!d.turnos.length&&!d.historial.length));
  assert.equal(m.paraBloque(333).bloque.inicio,'2027-02-08');
});
test('Un permiso en cualquier día de comisión excluye del periodo completo y se revisa el borrador',()=>{
  const d=m.bloqueVacio()[fecha];
  d.turnos.push(m.nuevoTurno('t','M','GO'));
  const permiso={policia_id:'a',tipo:'AP',fecha_inicio:'2027-01-13',fecha_fin:'2027-01-13'};
  assert.equal(m.vistaDia(preparar([]),fecha,d).resultados[0].estado,'Comisión');
  assert.equal(m.vistaDia(preparar([permiso]),fecha,d).resultados[0].estado,'Trabaja');
  assert.equal(m.vistaDia(preparar([permiso]),permiso.fecha_inicio,d).resultados[0].estado,'AP');
  assert.equal(m.vistaDia(preparar([],{...c,excluidos_manuales:['a']}),fecha,d).resultados[0].estado,'Trabaja');
});
test('Las modificaciones posteriores a un cierre no cambian el servicio que se prestó',()=>{
  const dias=m.bloqueVacio();
  dias[fecha].turnos.push(m.nuevoTurno('t','M','GO'));
  dias[fecha]=m.cerrarDia(preparar([],{...c,excluidos_manuales:['a']}),fecha,dias,undefined,{t:{inicio:'07:30',fin:'14:30'}});
  assert.equal(m.vistaDia(preparar([]),fecha,dias[fecha]).resultados[0].estado,'Trabaja');
  assert.equal(m.serviciosParciales(preparar([]),dias).get('a'),1);
});
test('Una comisión iniciada a mitad del bloque se computa incluso sin borrador el primer lunes',()=>{
  const viernes='2027-01-15';
  const datos=preparar([],{fecha_inicio:viernes,fecha_fin:viernes});
  const dias={[viernes]:m.bloqueVacio()[viernes]};
  dias[viernes].turnos.push({...m.nuevoTurno('t','M','GO'),comision:true});
  dias[viernes]=m.cerrarDia(datos,viernes,dias,undefined,{t:{inicio:'07:30',fin:'14:30'}});
  assert.equal(m.generadasComision(datos,dias).get('a'),0.5);
});
