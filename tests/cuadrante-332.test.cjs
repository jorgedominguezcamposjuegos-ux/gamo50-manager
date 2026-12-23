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

const permisoDia = {id:'p',policia_id:'a',tipo:'AP',fecha_inicio:fecha,fecha_fin:fecha};
const datosDia = (permiso=permisoDia) => ({plantilla:[persona],permisos:[permiso],comisiones:[]});
const filaDia = (dia,datos=datosDia()) => m.vistaDia(datos,fecha,dia).resultados.find(v=>v.p.id==='a');

test('AP de martes a domingo: un turno real y tres AP computan cuatro servicios, incluido el domingo',()=>{
  const semana = m.bloqueVacio(), dias=m.semanas[0];
  const datos=datosDia({...permisoDia,fecha_inicio:dias[1],fecha_fin:dias[6]});
  const acumulado=[];
  dias.forEach((f,i)=>{
    if ([0,2,3,6].includes(i)) semana[f].turnos.push({...m.nuevoTurno('t','M','EXACTO'),equipos:['52','53']});
    else if (i!==5) semana[f].turnos.push({...m.nuevoTurno('t','M','EXACTO'),equipos:['58','59']});
    semana[f]=m.cerrarDia(datos,f,semana,undefined,{t:{inicio:'07:30',fin:'14:30'}});
    acumulado.push(m.serviciosParciales(datos,semana).get('a'));
  });
  assert.deepEqual(acumulado,[1,1,2,3,3,3,4]);
  assert.deepEqual(dias.filter(f=>semana[f].cierre.noDisfrutados.length),[dias[1],dias[4],dias[5]]);
  assert.equal(semana[dias[6]].cierre.efectivos[0].personas.length,0);
  assert.equal(m.objetivo(datos,persona).base,16);
});
for (const permiso of [permisoDia,{...permisoDia,tipo:'VA'},{...permisoDia,tipo:'VA',suelta:true,fecha_fin:'2027-01-15'}]) {
  test(permiso.tipo+' '+permiso.fecha_fin+' · automático según turno, cambio en ambos sentidos y restauración',()=>{
    const datos=datosDia(permiso),semana=m.bloqueVacio(),dia=semana[fecha];
    const fila=()=>filaDia(dia,datos);
    assert.equal(fila().noDisfrutado,true);
    assert.equal(fila().estado,'Libre');
    dia.turnos.push(m.nuevoTurno('t','M','SO'));
    assert.equal(fila().noDisfrutado,false);
    assert.equal(fila().estado,permiso.tipo);
    assert.equal(m.serviciosParciales(datos,semana).size,0);
    m.ajustarDisfrute(dia,fila(),true);
    assert.equal(fila().ajusteManual,true);
    assert.equal(fila().noDisfrutado,true);
    semana[fecha]=m.cerrarDia(datos,fecha,semana);
    assert.equal(m.serviciosParciales(datos,semana).get('a')||0,0);
    assert.equal(semana[fecha].cierre.noDisfrutados[0].permiso,permiso.id);
    const reabierto=m.reabrirDia(structuredClone(semana[fecha]));
    assert.equal(filaDia(reabierto,datos).noDisfrutado,true);
    m.ajustarDisfrute(reabierto,filaDia(reabierto,datos),null);
    assert.equal(filaDia(reabierto,datos).noDisfrutado,false);
    reabierto.turnos=[];
    assert.equal(filaDia(reabierto,datos).noDisfrutado,true);
    m.ajustarDisfrute(reabierto,filaDia(reabierto,datos),false);
    assert.equal(filaDia(reabierto,datos).noDisfrutado,false);
    semana[fecha]=m.cerrarDia(datos,fecha,{[fecha]:reabierto});
    assert.equal(m.serviciosParciales(datos,semana).get('a'),1);
    assert.equal(semana[fecha].historial.length,3);
  });
}
test('Respeta cierres antiguos y ajustes explícitos sin trasladarlos a otro permiso',()=>{
  const dia=m.bloqueVacio()[fecha];
  dia.cierre={efectivos:[],ch:[],noDisfrutados:[],incidencias:{a:{tipo:'AP',id:'p'}}};
  assert.equal(filaDia(dia).noDisfrutado,false);
  assert.equal(m.serviciosParciales(datosDia(),{[fecha]:dia}).get('a'),1);
  const borrador=m.reabrirDia(dia);
  assert.equal(filaDia(borrador).noDisfrutado,true);
  borrador.noDisfrutado.a=false;
  assert.equal(filaDia(borrador).noDisfrutado,false);
  m.ajustarDisfrute(borrador,filaDia(borrador),false);
  assert.equal(filaDia(borrador,datosDia({...permisoDia,id:'distinto'})).noDisfrutado,true);
});
test('Las VA ordinarias, las anuales y otras situaciones quedan al margen del ajuste',()=>{
  const dia=m.bloqueVacio()[fecha];
  for (const permiso of [{tipo:'VA',fecha_fin:'2027-01-15'},{tipo:'VA',suelta:false},{tipo:'AFG'},{tipo:'BJ'},{tipo:'PSS'}]) {
    const fila=filaDia(dia,datosDia({...permisoDia,...permiso}));
    assert.equal(fila.revisable,false);
    assert.equal(fila.estado,permiso.tipo);
  }
});
test('El turno se calcula por persona con EO, dos SO, libre individual y refuerzo',()=>{
  const dia=m.bloqueVacio()[fecha],t=m.nuevoTurno('t','T','EO');
  dia.turnos.push(t);
  t.eo='55';
  assert.equal(filaDia(dia).noDisfrutado,true);
  t.refuerzos=['a'];
  assert.equal(filaDia(dia).noDisfrutado,false);
  t.refuerzos=[]; t.tipo='2SO';
  assert.equal(filaDia(dia).noDisfrutado,false);
  dia.estados.a='Libre';
  assert.equal(filaDia(dia).noDisfrutado,true);
  delete dia.estados.a;
  t.retirados=['a'];
  assert.equal(filaDia(dia).noDisfrutado,true);
  t.retirados=[];t.comision=true;
  assert.equal(filaDia(dia).noDisfrutado,true);
});
test('Mando automático y SO manual completo computan el permiso sin incluir al ausente en la dotación',()=>{
  const dia=m.bloqueVacio()[fecha], datos=datosDia();
  datos.plantilla.push({...persona,id:'b'},{...persona,id:'c'});
  const t=m.nuevoTurno('t','M','MANUAL');
  dia.turnos=[t];t.refuerzos=['b'];
  assert.equal(filaDia(dia,datos).noDisfrutado,true);
  t.refuerzos.push('c');
  assert.equal(filaDia(dia,datos).noDisfrutado,false);
  datos.plantilla[0]={...persona,so:'EM',equipo:'50'};
  t.tipo='GO';
  assert.equal(filaDia(dia,datos).noDisfrutado,false);
  assert.equal(m.vistaDia(datos,fecha,dia).filas[0].trabajan.length,2);
});
