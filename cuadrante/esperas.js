'use strict';
// Separado del motor de turnos: solo los permisos concedidos en Firestore afectan al servicio.
const urlEsperas='https://script.google.com/macros/s/AKfycbzDwNkr7Wf1sVOhx-qtLROUeu27ujdTVO00y4lRS2aO6jWOXmpKiAwrU0Lx88qVw78U/exec';
let listaEspera=[], estadoEspera='Consultando lista de espera…', consultaEspera=0, temporizadorEspera, resolviendo=false;
async function apiEspera(api,body={}) {
  const response=await fetch(urlEsperas+'?api='+api,{method:'POST',credentials:'omit',
    body:JSON.stringify(body),signal:AbortSignal.timeout(60000)});
  const result=await response.json();
  if(!result.ok) throw Error(result.error);
  return result.data;
}
function programarEsperas(){
  clearTimeout(temporizadorEspera);
  temporizadorEspera=setTimeout(cargarEsperas,1200);
}
async function cargarEsperas(){
  if(resolviendo || fallo) return;
  const n=++consultaEspera;
  estadoEspera='Actualizando esperas…'; pintarEsperas();
  try {
    const rows=await apiEspera('esperas');
    if(n!==consultaEspera) return;
    if(!Array.isArray(rows)) throw Error();
    listaEspera=rows;
    estadoEspera='';
  } catch {
    if(n!==consultaEspera) return;
    listaEspera=[];
    estadoEspera='No se pudo consultar la lista de espera. Vuelve a intentarlo.';
  }
  pintarEsperas();
}
function iniciarEsperas(){
  $('editor').addEventListener('click',e=>{
    const ref=e.target.closest('[data-solicitud]')?.dataset.solicitud;
    if(ref) abrirEspera(listaEspera.find(r=>r.ref===ref));
    if(e.target.closest('[data-refrescar-esperas]')) cargarEsperas();
  });
  document.addEventListener('visibilitychange',()=>{if(!document.hidden) programarEsperas();});
  cargarEsperas();
}
const esperaEn=f=>listaEspera.filter(r=>r.days.some(d=>d.date===f));
const personaEspera=r=>datos.plantilla.find(p=>p.id===r.personId);
const tipoEspera=r=>r.loose?'VA suelta':r.type;
function pintarEsperas(){
  const panel=$('esperas-dia');
  if(!panel || vista!=='editar') return;
  for(const btn of $('editor').querySelectorAll('[data-fecha]')){
    btn.querySelector('.marca-espera')?.remove();
    const count=esperaEn(btn.dataset.fecha).length;
    if(count) btn.insertAdjacentHTML('beforeend','<small class="marca-espera">'+count+' en espera</small>');
  }
  const rows=esperaEn(fecha);
  const badge=(r,full=false)=>{
    const p=personaEspera(r);
    return `<button type="button" class="marca-espera" data-solicitud="${escape(r.ref)}">${full?escape('Gamo '+p?.equipo+' · '+p?.nombre+' · '):''}${escape(tipoEspera(r))} en espera</button>`;
  };
  panel.className=rows.length?'con-espera':'';
  panel.innerHTML=`<div class="acciones"><strong>${escape(estadoEspera || (rows.length?rows.length+' en espera por cupo · Siguen disponibles':'Sin esperas de cupo para este día'))}</strong>
    <button type="button" data-refrescar-esperas>Actualizar esperas</button></div>
    <div class="acciones">${rows.map(r=>badge(r,true)).join('')}</div>`;
  for(const node of $('editor').querySelectorAll('[data-aviso-espera]'))
    node.innerHTML=rows.filter(r=>r.personId===node.dataset.avisoEspera).map(r=>badge(r)).join('');
}
function impactoEspera(f,p){
  if(!semana[f]?.turnos.length) return 'Sin planificar';
  if(semana[f].cierre) return 'Día cerrado';
  const filas=motor.vistaDia(datos,f,semana[f]).filas.filter(row=>row.trabajan.some(v=>v.id===p.id));
  return filas.map(row=>{
    const restante=row.computables-1;
    return `<span class="${restante<row.minimo?'deficit':''}">${escape(motor.turnos[row.t.turno])} · ${row.computables} → ${restante} (mín. ${row.minimo})</span>`;
  }).join('<br>') || 'No trabaja';
}
function abrirEspera(r){
  if(!r||!personaEspera(r)||resolviendo) return;
  const dialog=$('decision-espera'), p=personaEspera(r);
  const parcial=!r.modification && r.days.length>1;
  const day=d=>corta(d)+'/'+d.slice(2,4);
  dialog.innerHTML=`<h2 id="nombre-espera">${escape(p.nombre)} · Gamo ${escape(p.equipo)}</h2>
  <p>${escape(r.ref)} · ${r.modification?'Modificación · ':''}${escape(tipoEspera(r))} · En espera por cupo</p>
  <p class="guia">Personal del turno si se concede cada día. El cupo del SO excluye al JSO.</p>
  <table><thead><tr><th>Día</th><th>Cargo</th><th>Cupo SO actual</th><th>Servicio</th></tr></thead>
  <tbody>${r.days.map(d=>`<tr><td><label>${parcial?`<input type="checkbox" value="${escape(d.date)}" data-dia-espera>`:''}${day(d.date)}</label></td><td>${d.exercise}</td><td class="${d.count>=2?'deficit':''}">${d.count}/2</td><td>${impactoEspera(d.date,p)}</td></tr>`).join('')}</tbody></table>
  ${r.end>r.days.at(-1).date?`<p>La cobertura de VA se extiende hasta el ${day(r.end)}.</p>`:''}
  <p class="guia">${escape(r.warnings.join(' · '))}</p>
  ${parcial?`<section id="opciones-parcial" hidden><strong id="cuenta-parcial"></strong>
    <select id="resto-espera" aria-label="Destino de los demás días"><option value="">Elige qué hacer con el resto</option><option value="keep">Mantener en espera por tramos con la prioridad original</option><option value="drop">Dejar sin efecto</option></select>
    <label><input id="acuerdo-espera" type="checkbox"> El interesado acepta estos días y el destino del resto.</label></section>`:''}
  <p role="alert" class="deficit" id="error-espera"></p>
  <div class="acciones"><button data-decision="grant" class="primario">Conceder todo</button>
  ${parcial?'<button data-decision="partial" disabled>Conceder selección</button>':''}
  <button data-decision="deny" class="deficit">Denegar solicitud</button>
  <button data-decision="close">Mantener en espera</button></div>`;
  const selected=()=>Array.from(dialog.querySelectorAll('[data-dia-espera]:checked'),i=>i.value);
  dialog.onchange=e=>{
    if(!parcial) return;
    if(e.target.id!=='acuerdo-espera') $('acuerdo-espera').checked=false;
    const n=selected().length, some=n>0&&n<r.days.length;
    $('opciones-parcial').hidden=!some;
    $('cuenta-parcial').textContent=n+' de '+r.days.length+' días seleccionados';
    dialog.querySelector('[data-decision="partial"]').disabled=!(some&&$('acuerdo-espera').checked&&$('resto-espera').value);
    dialog.querySelector('[data-decision="grant"]').disabled=some;
  };
  dialog.oncancel=e=>{if(resolviendo)e.preventDefault();};
  dialog.onclick=async e=>{
    const action=e.target.dataset.decision;
    if(!action||resolviendo) return;
    if(action==='close') return dialog.close();
    const days=selected(), keep=$('resto-espera')?.value==='keep';
    const msg=action==='partial'?'Conceder '+days.map(day).join(', ')+(keep?' y mantener el resto en espera':' y dejar sin efecto el resto'):action==='deny'?'Denegar la solicitud completa':'Conceder todo el periodo';
    if(!confirm(msg+' a '+p.nombre+' y enviar correo?')) return;
    resolviendo=true; ++consultaEspera;
    dialog.querySelectorAll('button,input,select').forEach(b=>b.disabled=true);
    $('error-espera').textContent='Guardando decisión…';
    try {
      const result=await apiEspera('resolver-espera',{ref:r.ref,version:r.version,action,days,keep,consent:$('acuerdo-espera')?.checked===true});
      dialog.close();
      alert(result.message+(result.delivery==='sent'?' Correo enviado.':' Revisa el envío del correo en gestión.'));
    } catch(err){
      $('error-espera').textContent='Comprueba la lista actualizada antes de repetir. '+err.message;
      const close=dialog.querySelector('[data-decision="close"]');
      close.disabled=false; close.textContent='Cerrar';
    } finally {resolviendo=false;cargarEsperas();}
  };
  dialog.showModal();
}
