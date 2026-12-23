'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const manual = require('../integracion-permisos/manual-web.js');
const familia = require('../integracion-permisos/familiares.js');
const adaptador = require('../integracion-permisos/adaptador-g50.cjs');
const calendario = require('../integracion-permisos/calendario-granada.js').configuracion();
const motor = require('../prototipo-permisos/motor.js');
const {getDisponibilidad,getComisionEfectivos} = require('../js/validation.js');
const cuadrante = require('../cuadrante/cuadrante.js');

const persona = {id:'a',nombre:'Persona de prueba',so:'51',equipo:'52',funcion:'Componente',categoria:'Policía'};
const anterior = {id:'antiguo',data:{tipo:'AFG',policia_id:'a',fecha_inicio:'2026-12-01',fecha_fin:'2026-12-03',otro:'sin cambios'}};
function entorno() {
  const snapshot = {control:{version:1},efectivos:[{id:'a',data:persona}],permisos:[structuredClone(anterior)]};
  const repo = {
    snapshot: () => structuredClone(snapshot),
    commit(plan) {
      assert.equal(plan.expectedVersion,snapshot.control.version);
      for (const op of plan.operations) {
        assert.notEqual(op.id,anterior.id);
        const pos = snapshot.permisos.findIndex(p=>p.id===op.id);
        if (op.action==='eliminar') snapshot.permisos.splice(pos,1);
        else if (pos >= 0) Object.assign(snapshot.permisos[pos].data,op.data);
        else snapshot.permisos.push({id:op.id,data:op.data});
      }
      snapshot.control.version++;
      assert.deepEqual(snapshot.permisos[0],anterior);
    }
  };
  const db = {collection:()=>({doc:()=>({id:crypto.randomUUID()})})};
  return {repo,guardar:(form,force=false)=>manual.guardar(db,form,force,repo),
    lista:()=>snapshot.permisos.slice(1).map(p=>({...p.data,id:p.id})),snapshot};
}
const fecha = n=>'2027-01-'+n;
const base = {tipo:'AFG', policia_id:'a', fecha_inicio:fecha(11), fecha_fin:fecha(12)};
const fraccion = {...base,tipo:'FA',ficha:{fraccion:'si'},otrosTramos:[{inicio:fecha(15),fin:fecha(15)}]};
const duelo = {fraccion:'si',servicio:true,localidad:'Granada',distancia:'misma',parentesco:'afin1',hecho:'2026-12-14',jornada:true,justificante:true};
function disponibilidad(permisos, inicio, fin=inicio) {
  const datos = {permisos,efectivos:[persona],comisiones_servicio:[]};
  return getDisponibilidad(datos,inicio,fin).disponibles.length;
}
test('El AFG pendiente exige confirmación y ocupa las fechas en base, comisión y cuadrante',async()=>{
  const e=entorno();
  await assert.rejects(e.guardar(base),{code:'G50_AVISO'});
  assert.equal(e.lista().length,0);
  await e.guardar(base,true);
  const permisos=e.lista();
  assert.equal(permisos[0].familiar_g50.estado,'pendiente');
  assert.equal(disponibilidad(permisos,fecha(11)),0);
  assert.equal(disponibilidad(permisos,fecha(12)),0);
  assert.equal(disponibilidad(permisos,fecha(13)),1);
  const c={fecha_inicio:fecha(12),fecha_fin:fecha(16)};
  const datos={permisos,efectivos:[persona],comisiones_servicio:[c]};
  assert.equal(getComisionEfectivos(datos,c).elegibles.length,0);
  assert.equal(getDisponibilidad(datos,fecha(13),fecha(13)).disponibles.length,1);
  const dia=cuadrante.bloqueVacio()[fecha(11)];
  dia.turnos.push(cuadrante.nuevoTurno('t','M','GO'));
  assert.equal(cuadrante.vistaDia({plantilla:[persona],permisos,comisiones:[c]},fecha(11),dia).filas[0].trabajan.length,0);
  assert.equal(cuadrante.objetivo({plantilla:[persona],permisos,comisiones:[]},persona).dias,26);
});
test('FA discontinua permite el hueco, excluye comisiones solo si hay cruce y se valida desde el segundo tramo',async()=>{
  const e=entorno();
  await e.guardar(fraccion,true);
  assert.equal(e.snapshot.control.version,2);
  const permisos=e.lista();
  assert.equal(permisos.length,2);
  assert.deepEqual([11,12,13,14,15,16].map(n=>disponibilidad(permisos,fecha(n))),[0,0,1,1,0,1]);
  assert.equal(disponibilidad(permisos,fecha(13),fecha(14)),1);
  const otro={...base,tipo:'BJ',fecha_inicio:fecha(13),fecha_fin:fecha(13)};
  assert.equal(disponibilidad([...permisos,otro],fecha(13)),0);
  const c={fecha_inicio:fecha(13),fecha_fin:fecha(14)};
  const datos={permisos,efectivos:[persona],comisiones_servicio:[c]};
  assert.equal(getComisionEfectivos(datos,c).elegibles.length,1);
  assert.equal(getComisionEfectivos(datos,{...c,fecha_fin:fecha(15)}).elegibles.length,0);
  const dia=cuadrante.bloqueVacio()[fecha(11)];
  dia.turnos.push(cuadrante.nuevoTurno('t','M','GO'));
  const d={plantilla:[persona],permisos,comisiones:[]};
  assert.deepEqual([11,12,13,14,15].map(n=>cuadrante.vistaDia(d,fecha(n),dia).resultados[0].estado),['FA','FA','Trabaja','Trabaja','FA']);
  assert.equal(cuadrante.objetivo(d,persona).dias,25);
  const edit=manual.edicion(permisos[1],permisos);
  assert.equal(edit.fecha_inicio,fecha(11));
  assert.deepEqual(edit.otrosTramos,fraccion.otrosTramos);
  await e.guardar({...edit,ficha:duelo});
  assert.ok(e.lista().every(x=>x.familiar_g50.estado==='validado'));
  assert.deepEqual(e.lista().map(x=>x.id),permisos.map(x=>x.id));
  assert.equal(disponibilidad(e.lista(),fecha(14)),1);
  assert.doesNotMatch(JSON.stringify(e.lista()),/Granada|afin1|parentesco|2026-12-14/);
  await assert.rejects(e.guardar(edit,true),/cambiado/);
  await assert.rejects(manual.eliminar(null,edit,e.repo),/cambiado/);
  const actual=manual.edicion(e.lista()[0],e.lista());
  await manual.eliminar(null,actual,e.repo);
  assert.deepEqual(e.lista(),[]);
  assert.equal(disponibilidad(e.lista(),fecha(11)),1);
});
test('El motor de peticiones recibe tramos ordinarios y respeta los huecos sin cargar saldos',async()=>{
  const e=entorno();
  await e.guardar(fraccion,true);
  e.snapshot.efectivos.push({id:'j',data:{nombre:'Mando de prueba',so:'51',equipo:'51',funcion:'JSO'}});
  const state=adaptador.estadoParaComparar(adaptador.leer(e.snapshot),calendario);
  const evaluar=n=>motor.evaluar({type:'AP',personId:'a',start:fecha(n),end:fecha(n),coverageStart:fecha(n),coverageEnd:fecha(n),segments:[{exercise:2027,start:fecha(n),end:fecha(n)}]},state);
  assert.equal(evaluar(11).code,'SOLAPAMIENTO');
  assert.equal(evaluar(13).kind,'granted');
  assert.equal(evaluar(15).code,'SOLAPAMIENTO');
  assert.deepEqual(motor.contadores(state),[]);
});
test('Fechas incoherentes, tramos solapados o incompletos no se fuerzan ni se guardan parcialmente',async()=>{
  const e=entorno();
  for (const t of [{inicio:fecha(12),fin:fecha(15)},{inicio:fecha(14),fin:fecha(13)},{inicio:'',fin:''}])
    await assert.rejects(e.guardar({...fraccion,otrosTramos:[t]},true));
  await assert.rejects(e.guardar({...base,ficha:{motivo:'intervencion',reposo:'no'}},true),/reposo/);
  await assert.rejects(e.guardar({...base,ficha:{motivo:'hospital',ingreso:fecha(11),situacion:'alta',alta:fecha(11),reposo:'no'}},true),/alta/);
  await assert.rejects(e.guardar({...fraccion,fecha_inicio:'2026-12-02'},true),/Interrumpe/);
  assert.deepEqual(e.lista(),[]);
});
test('Al acortar, una confirmación sustituye el conjunto y libera los días retirados',async()=>{
  const e=entorno();
  await e.guardar({...fraccion,ficha:duelo});
  const edit=manual.edicion(e.lista()[1],e.lista());
  const corto={...edit,ficha:{...duelo,fraccion:'no'}};
  await assert.rejects(e.guardar(corto),{code:'G50_AVISO'});
  await e.guardar(corto,true);
  assert.equal(e.lista().length,1);
  assert.equal(disponibilidad(e.lista(),fecha(15)),1);
  assert.equal(e.snapshot.control.version,3);
});
test('Solo se controla el primer inicio de FA. El fin y tramos posteriores pueden superar las cuatro semanas',()=>{
  const form={...fraccion,ficha:duelo};
  assert.equal(familia.evaluar(form).estado,'validado');
  assert.equal(familia.evaluar({...form,ficha:{...duelo,hecho:'2026-12-13'}}).estado,'pendiente');
  for(const [parentesco,distancia,dias] of [['cons1','misma',10],['conyuge','distinta',10],['afin1','misma',3],['grado2','distinta',5]])
    assert.equal(familia.evaluar({...form,ficha:{...duelo,parentesco,distancia}}).dias,dias);
});
test('En AFG se distinguen cuatro motivos y se comprueba la convivencia y el calendario policial',()=>{
  const f={hecho:fecha(11),parentesco:'cons1',justificante:true,jornada:true};
  const evaluar=patch=>familia.evaluar({...base,ficha:{...f,...patch}});
  for(const patch of [{motivo:'hospital',ingreso:fecha(11),acreditaIngreso:true,situacion:'continua'},
    {motivo:'intervencion',reposo:'si'},{motivo:'accidente',accidente:'inmediato'},{motivo:'enfermedad',gravedad:true,recaida:'no'}])
    assert.equal(evaluar(patch).estado,'validado');
  assert.equal(evaluar({motivo:'enfermedad',gravedad:true,recaida:'si'}).estado,'pendiente');
  assert.equal(evaluar({motivo:'intervencion',reposo:'si',parentesco:'conviviente'}).estado,'pendiente');
  assert.equal(evaluar({motivo:'intervencion',reposo:'si',parentesco:'grado2'}).dias,4);
  const propuesta=inicio=>familia.evaluar({...base,fecha_inicio:inicio,fecha_fin:inicio,ficha:{...f,hecho:inicio,motivo:'accidente'}});
  assert.deepEqual(propuesta('2026-12-23').propuesta,['2026-12-23','2026-12-28','2026-12-29','2026-12-30','2027-01-04']);
  assert.equal(propuesta('2027-02-26').propuesta[1],'2027-03-02');
  assert.equal(propuesta('2027-04-30').propuesta[1],'2027-05-04');
  assert.equal(propuesta('2028-01-03').estado,'pendiente');
  assert.deepEqual(propuesta('2028-01-03').propuesta,[]);
});
test('Los documentos antiguos se abren sin migración y el resto de permisos mantiene sus propios datos', async()=>{
  const e=entorno();
  const previo=manual.edicion({...anterior.data,id:anterior.id});
  assert.equal(previo.familiar_g50,undefined);
  await e.guardar({...base,tipo:'BJ'});
  assert.equal(e.lista()[0].familiar_g50,undefined);
  await assert.rejects(e.guardar({...base,ficha:{motivo:'accidente',parentesco:'cons1',justificante:true,hecho:fecha(11),jornada:true,accidente:'inmediato'}}),/Coincide con BJ/);
  assert.equal(e.lista().length,1);
  assert.deepEqual(e.snapshot.permisos[0],anterior);
});
