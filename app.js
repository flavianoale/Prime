
/* ASCENSÃO OS PRIME v4 — offline PWA — estado local
   Foco: cutting adaptativo + treino sem limite de carga + opções em config + relatório
*/
const $ = (s)=>document.querySelector(s);
const $$ = (s)=>Array.from(document.querySelectorAll(s));
const todayISO = ()=> new Date().toISOString().slice(0,10);

const RANKS = [
  {name:"Recruta", min:0},
  {name:"Soldado", min:500},
  {name:"Elite", min:1500},
  {name:"Comandante", min:3500},
  {name:"General", min:7000},
  {name:"Lenda", min:12000},
];

const DEFAULTS = {
  version: 4,
  startedOn: todayISO(),
  dayIndex: 1,
  xp: 0,
  integrity: 100,
  streak: 0,
  pillars: {proto:false, diet:false, train:false, study:false, bible:false},
  strictMode: false,
  theme: "atari",
  profile: {weight:86, heightCm:171, bf:25, sex:"M", act:1.45},
  cutting: {mode:"moderado", kcalManual:""},
  schedule: {wake:"04:40", sleep:"22:30"},
  trainPlan: "full3",
  diet: {
    locked:false,
    history: [],
    meals: {}, // mealId -> {optId, mult}
    waterMl: 0,
    steps: 0
  },
  train: {
    todaySets: [], // {ts, exId, exName, weight, reps}
    doneToday:false
  },
  study: {
    subjectList:["Cálculo","Genética","Morfologia","Leitura e Produção","Outros"],
    todayMinutes:0,
    timer: {preset:25, running:false, startedAt:0, totalSec:0, elapsedSec:0, subject:"Cálculo"}
  },
  bible: {doneDays:[]}, // list of ISO dates marked done
  weights: [], // {date, weight}
  reports: []
};

function loadState(){
  const raw = localStorage.getItem("ascensao_state");
  if(!raw) return structuredClone(DEFAULTS);
  try{
    const s = JSON.parse(raw);
    if(!s.version || s.version < DEFAULTS.version){
      // simple migration
      const merged = structuredClone(DEFAULTS);
      deepMerge(merged, s);
      merged.version = DEFAULTS.version;
      return merged;
    }
    return s;
  }catch(e){
    return structuredClone(DEFAULTS);
  }
}
function saveState(){ localStorage.setItem("ascensao_state", JSON.stringify(state)); }
function deepMerge(target, src){
  for(const k of Object.keys(src)){
    if(src[k] && typeof src[k]==="object" && !Array.isArray(src[k])){
      if(!target[k] || typeof target[k] !== "object") target[k] = {};
      deepMerge(target[k], src[k]);
    } else {
      target[k] = src[k];
    }
  }
}

let state = loadState();

function clamp(n,a,b){ return Math.max(a, Math.min(b,n)); }

function levelFromXP(xp){
  // progressive: lvl^2 * 200
  let lvl = 1;
  while(xp >= (lvl*lvl*200)) lvl++;
  return lvl;
}
function rankFromXP(xp){
  let r = RANKS[0].name;
  for(const it of RANKS){
    if(xp >= it.min) r = it.name;
  }
  return r;
}
function addXP(amount, reason=""){
  state.xp = Math.max(0, state.xp + amount);
  flashStatus(`+${amount} XP ${reason?("("+reason+")"):""}`.trim());
  saveState();
  renderHUD();
}
function addIntegrity(delta, reason=""){
  state.integrity = clamp(state.integrity + delta, 0, 100);
  flashStatus(`${delta>=0?"+":""}${delta} INT ${reason?("("+reason+")"):""}`.trim());
  saveState();
  renderHUD();
}
function setPillar(key, val){
  state.pillars[key]=val;
  saveState();
  renderPillars();
  renderDayProgress();
}
function dayProgressPct(){
  const vals = Object.values(state.pillars).filter(Boolean).length;
  return Math.round((vals/5)*100);
}

function flashStatus(msg){
  $("#statusLine").textContent = msg || "Pronto.";
}

function parseHHMM(s){
  const m = /^(\d{1,2}):(\d{2})$/.exec((s||"").trim());
  if(!m) return null;
  const hh = parseInt(m[1],10), mm = parseInt(m[2],10);
  if(hh<0||hh>23||mm<0||mm>59) return null;
  return {hh,mm, minutes: hh*60+mm};
}
function nowMinutes(){
  const d = new Date();
  return d.getHours()*60 + d.getMinutes();
}

function missionForNow(){
  // Simple windows: wake->proto, mid->service, afternoon->study, evening->train/diet, night->bible, sleep->sleep
  const wake = parseHHMM(state.schedule.wake) || {minutes:280}; // 04:40
  const sleep = parseHHMM(state.schedule.sleep) || {minutes:1350}; // 22:30
  const t = nowMinutes();
  // define windows relative
  const m1 = wake.minutes;
  const m2 = m1 + 120;      // 2h after wake: protocolo
  const m3 = m2 + 240;      // service/work
  const m4 = m3 + 180;      // study
  const m5 = m4 + 120;      // train
  const m6 = sleep.minutes; // bible/close
  if(t < m1) return {id:"sleep", label:"DORMIR / RECUPERAR (não negocia)"};
  if(t < m2) return {id:"proto", label:"PROTOCOLO MATINAL (cama, água, oração, alongamento)"};
  if(t < m3) return {id:"service", label:"SERVIÇO / FAZENDA / ROTINA (executar sem drama)"};
  if(t < m4) return {id:"study", label:"ESTUDO (1 bloco mínimo, 2 blocos ideal)"};
  if(t < m5) return {id:"train", label:"TREINO (mínimo 3 sets, ideal completo)"};
  if(t < m6) return {id:"bible", label:"BÍBLIA / LEITURA / FECHAMENTO DO DIA"};
  return {id:"sleep", label:"HORA DE DORMIR. Fecha tudo."};
}

/* Diet data with grams */
const FOOD_DB = {
  // per 100g or per unit macros: kcal, p,c,f
  "arroz_cozido": {name:"Arroz cozido", per:100, kcal:130, p:2.4, c:28.0, f:0.3, unit:"g"},
  "feijao_cozido": {name:"Feijão cozido", per:100, kcal:76, p:4.8, c:13.6, f:0.5, unit:"g"},
  "frango_peito": {name:"Frango (peito) cozido", per:100, kcal:165, p:31.0, c:0.0, f:3.6, unit:"g"},
  "ovo": {name:"Ovo", per:1, kcal:70, p:6.0, c:0.4, f:5.0, unit:"un"},
  "pao_frances": {name:"Pão francês", per:1, kcal:135, p:4.5, c:26.0, f:1.5, unit:"un"},
  "banana": {name:"Banana", per:1, kcal:90, p:1.1, c:23.0, f:0.3, unit:"un"},
  "aveia": {name:"Aveia", per:40, kcal:150, p:5.0, c:27.0, f:3.0, unit:"g"}, // 40g portion base
  "whey": {name:"Whey", per:30, kcal:120, p:24.0, c:3.0, f:2.0, unit:"g"}, // 30g scoop
  "batata_doce": {name:"Batata-doce cozida", per:100, kcal:86, p:1.6, c:20.0, f:0.1, unit:"g"},
  "carne_moida_magra": {name:"Carne moída magra", per:100, kcal:180, p:26.0, c:0.0, f:8.0, unit:"g"},
  "salada": {name:"Salada (folhas)", per:100, kcal:20, p:1.5, c:3.0, f:0.2, unit:"g"},
  "azeite": {name:"Azeite", per:10, kcal:90, p:0.0, c:0.0, f:10.0, unit:"g"}, // 10g
  "iogurte_grego": {name:"Iogurte grego", per:170, kcal:150, p:15.0, c:12.0, f:4.0, unit:"g"},
  "macarrao_cozido": {name:"Macarrão cozido", per:100, kcal:158, p:5.8, c:30.9, f:0.9, unit:"g"},
};

const MEALS = [
  {id:"cafe", name:"Café da manhã"},
  {id:"almoco", name:"Almoço"},
  {id:"lanche", name:"Lanche"},
  {id:"jantar", name:"Jantar"},
];

// 12 options each meal (some repeated patterns), each option is a "recipe": list of {foodId, qty} qty in food.per units
const MEAL_OPTIONS = {
  cafe: [
    opt("c1","Pão + ovos", [{f:"pao_frances",q:1},{f:"ovo",q:2}]),
    opt("c2","Aveia + banana", [{f:"aveia",q:1},{f:"banana",q:1}]),
    opt("c3","Whey + banana", [{f:"whey",q:1},{f:"banana",q:1}]),
    opt("c4","Omelete 3 ovos", [{f:"ovo",q:3}]),
    opt("c5","Iogurte grego + aveia", [{f:"iogurte_grego",q:1},{f:"aveia",q:1}]),
    opt("c6","Pão + whey", [{f:"pao_frances",q:1},{f:"whey",q:1}]),
    opt("c7","Ovos + salada", [{f:"ovo",q:2},{f:"salada",q:2}]),
    opt("c8","Arroz+ovo (rápido)", [{f:"arroz_cozido",q:2},{f:"ovo",q:2}]),
    opt("c9","Banana + iogurte", [{f:"banana",q:1},{f:"iogurte_grego",q:1}]),
    opt("c10","Aveia + whey", [{f:"aveia",q:1},{f:"whey",q:1}]),
    opt("c11","Pão + 1 ovo", [{f:"pao_frances",q:1},{f:"ovo",q:1}]),
    opt("c12","Whey (solo)", [{f:"whey",q:1}]),
  ],
  almoco: [
    opt("a1","Arroz + feijão + frango", [{f:"arroz_cozido",q:2},{f:"feijao_cozido",q:2},{f:"frango_peito",q:1.5}]),
    opt("a2","Batata-doce + frango", [{f:"batata_doce",q:3},{f:"frango_peito",q:1.5}]),
    opt("a3","Macarrão + carne moída", [{f:"macarrao_cozido",q:2},{f:"carne_moida_magra",q:1.5}]),
    opt("a4","Arroz + carne moída + salada", [{f:"arroz_cozido",q:2},{f:"carne_moida_magra",q:1.5},{f:"salada",q:2}]),
    opt("a5","Arroz+feijão+ovo", [{f:"arroz_cozido",q:2},{f:"feijao_cozido",q:2},{f:"ovo",q:3}]),
    opt("a6","Frango + salada + azeite", [{f:"frango_peito",q:2},{f:"salada",q:3},{f:"azeite",q:1}]),
    opt("a7","Arroz + frango + salada", [{f:"arroz_cozido",q:2},{f:"frango_peito",q:2},{f:"salada",q:2}]),
    opt("a8","Batata-doce + carne moída", [{f:"batata_doce",q:3},{f:"carne_moida_magra",q:1.5}]),
    opt("a9","Macarrão + frango", [{f:"macarrao_cozido",q:2},{f:"frango_peito",q:1.5}]),
    opt("a10","Arroz+feijão+carne", [{f:"arroz_cozido",q:2},{f:"feijao_cozido",q:2},{f:"carne_moida_magra",q:1.5}]),
    opt("a11","Arroz+ovo+salada", [{f:"arroz_cozido",q:2},{f:"ovo",q:3},{f:"salada",q:2}]),
    opt("a12","Frango (grande) + arroz", [{f:"frango_peito",q:2.5},{f:"arroz_cozido",q:2}]),
  ],
  lanche: [
    opt("l1","Whey + banana", [{f:"whey",q:1},{f:"banana",q:1}]),
    opt("l2","Iogurte grego", [{f:"iogurte_grego",q:1}]),
    opt("l3","Pão + 1 ovo", [{f:"pao_frances",q:1},{f:"ovo",q:1}]),
    opt("l4","Aveia + banana", [{f:"aveia",q:1},{f:"banana",q:1}]),
    opt("l5","Omelete 2 ovos", [{f:"ovo",q:2}]),
    opt("l6","Whey (solo)", [{f:"whey",q:1}]),
    opt("l7","Banana (solo)", [{f:"banana",q:1}]),
    opt("l8","Iogurte + aveia", [{f:"iogurte_grego",q:1},{f:"aveia",q:1}]),
    opt("l9","Pão (solo)", [{f:"pao_frances",q:1}]),
    opt("l10","Ovos + salada", [{f:"ovo",q:2},{f:"salada",q:2}]),
    opt("l11","Frango (snack)", [{f:"frango_peito",q:1}]),
    opt("l12","Feijão + arroz (snack)", [{f:"feijao_cozido",q:2},{f:"arroz_cozido",q:1.5}]),
  ],
  jantar: [
    opt("j1","Arroz + feijão + frango", [{f:"arroz_cozido",q:1.5},{f:"feijao_cozido",q:2},{f:"frango_peito",q:1.5}]),
    opt("j2","Frango + salada + azeite", [{f:"frango_peito",q:2},{f:"salada",q:3},{f:"azeite",q:1}]),
    opt("j3","Batata-doce + frango", [{f:"batata_doce",q:2.5},{f:"frango_peito",q:1.5}]),
    opt("j4","Carne moída + salada", [{f:"carne_moida_magra",q:2},{f:"salada",q:3}]),
    opt("j5","Arroz + ovos", [{f:"arroz_cozido",q:1.5},{f:"ovo",q:3}]),
    opt("j6","Macarrão + frango", [{f:"macarrao_cozido",q:1.5},{f:"frango_peito",q:1.5}]),
    opt("j7","Arroz+feijão+carne", [{f:"arroz_cozido",q:1.5},{f:"feijao_cozido",q:2},{f:"carne_moida_magra",q:1.5}]),
    opt("j8","Frango (grande) + arroz", [{f:"frango_peito",q:2.5},{f:"arroz_cozido",q:1.5}]),
    opt("j9","Omelete 3 ovos + salada", [{f:"ovo",q:3},{f:"salada",q:3}]),
    opt("j10","Arroz + salada + azeite", [{f:"arroz_cozido",q:1.5},{f:"salada",q:3},{f:"azeite",q:1}]),
    opt("j11","Feijão + carne", [{f:"feijao_cozido",q:2},{f:"carne_moida_magra",q:2}]),
    opt("j12","Frango (solo)", [{f:"frango_peito",q:2}]),
  ]
};

function opt(id, name, recipe){
  const totals = recipeTotals(recipe, 1);
  return {id, name, recipe, totals};
}
function recipeTotals(recipe, mult=1){
  let kcal=0,p=0,c=0,f=0;
  const lines = recipe.map(it=>{
    const food = FOOD_DB[it.f];
    const qty = it.q * mult;
    // qty is in "per" units
    const factor = qty;
    kcal += food.kcal * factor;
    p += food.p * factor;
    c += food.c * factor;
    f += food.f * factor;
    // grams/unit: qty*per
    const amount = (food.unit==="g") ? Math.round(food.per * qty) + " g" : (qty.toFixed(qty%1?1:0) + " un");
    return `${food.name}: ${amount}`;
  });
  return {kcal, p, c, f, lines};
}

function estimateBMR(){
  const w = Number(state.profile.weight)||86;
  const h = Number(state.profile.heightCm)||171;
  const bf = Number(state.profile.bf)||25;
  // Katch-McArdle when BF available
  const lbm = w*(1-bf/100);
  const bmr = 370 + 21.6*lbm;
  return Math.round(bmr);
}
function estimateTDEE(){
  const bmr = estimateBMR();
  const act = Number(state.profile.act)||1.45;
  return Math.round(bmr*act);
}
function cuttingDeficitPct(){
  const m = state.cutting.mode;
  if(m==="conservador") return 0.125;
  if(m==="agressivo") return 0.275;
  return 0.18;
}
function computeDietTargets(){
  const tdee = estimateTDEE();
  const manual = String(state.cutting.kcalManual||"").trim();
  const kcal = manual? Number(manual): Math.round(tdee*(1-cuttingDeficitPct()));
  // protein based on mode
  const w = Number(state.profile.weight)||86;
  const bf = Number(state.profile.bf)||25;
  const lbm = w*(1-bf/100);
  let prot = 2.2*lbm; // base
  if(state.cutting.mode==="agressivo") prot = 2.4*lbm;
  prot = Math.round(prot);
  const fat = Math.round(0.8*w);
  const kcalFromPF = prot*4 + fat*9;
  const carbs = Math.max(0, Math.round((kcal - kcalFromPF)/4));
  return {tdee, kcal, prot, fat, carbs, lbm: Math.round(lbm*10)/10};
}

/* Diet UI */
function renderDiet(){
  const tgt = computeDietTargets();
  $("#dietMetaLine").textContent = `Meta: ${tgt.kcal} kcal | P ${tgt.prot}g • C ${tgt.carbs}g • G ${tgt.fat}g | TDEE~${tgt.tdee} | LBM~${tgt.lbm}kg | Modo: ${state.cutting.mode}`;
  $("#btnDietLock").textContent = state.diet.locked ? "DESTRAVAR" : "TRAVAR DIA";

  const grid = $("#mealGrid");
  grid.innerHTML = "";
  for(const meal of MEALS){
    const card = document.createElement("div");
    card.className = "meal";
    const sel = state.diet.meals[meal.id] || {optId:"", mult:1};
    card.innerHTML = `
      <div class="mealhead">
        <div>
          <div class="mealtitle">${meal.name}</div>
          <div class="small muted">${sel.optId?("Selecionado: "+ sel.optId):"Escolha 1 opção"}</div>
        </div>
        <div class="small">${sel.mult.toFixed(1)}x</div>
      </div>
      <div class="mealopt"></div>
      <input class="slider" type="range" min="0.5" max="2.0" step="0.1" value="${sel.mult||1}">
      <div class="small muted lines"></div>
    `;
    const optWrap = card.querySelector(".mealopt");
    const slider = card.querySelector(".slider");
    const linesEl = card.querySelector(".lines");

    const opts = MEAL_OPTIONS[meal.id];
    for(const o of opts){
      const optEl = document.createElement("div");
      optEl.className = "opt" + (sel.optId===o.id? " sel":"");
      const t = recipeTotals(o.recipe, sel.optId===o.id ? (sel.mult||1) : 1);
      optEl.innerHTML = `
        <div class="optname">${o.name}</div>
        <div class="optmeta">${Math.round(t.kcal)} kcal • P ${Math.round(t.p)}g • C ${Math.round(t.c)}g • G ${Math.round(t.f)}g</div>
      `;
      optEl.addEventListener("click", ()=>{
        if(state.diet.locked) return flashStatus("Dieta travada. Destrave em cima.");
        pushDietHistory();
        state.diet.meals[meal.id] = {optId:o.id, mult: state.diet.meals[meal.id]?.mult || 1};
        saveState();
        renderDiet();
        renderDietTotals();
      });
      optWrap.appendChild(optEl);
    }

    slider.addEventListener("input", ()=>{
      if(state.diet.locked) return;
      const v = Number(slider.value);
      pushDietHistory();
      if(!state.diet.meals[meal.id]) state.diet.meals[meal.id] = {optId:"", mult:1};
      state.diet.meals[meal.id].mult = v;
      saveState();
      // update lines if selected
      renderDietTotals();
      renderDiet(); // simple rerender to update text/lines
    });

    // show grams lines for selected
    if(sel.optId){
      const o = opts.find(x=>x.id===sel.optId);
      const t = recipeTotals(o.recipe, sel.mult||1);
      linesEl.textContent = "Porções: " + t.lines.join(" • ");
    }else{
      linesEl.textContent = "Porções aparecem após selecionar.";
    }

    grid.appendChild(card);
  }
  renderDietTotals();
}

function dietDayTotals(){
  let kcal=0,p=0,c=0,f=0;
  for(const meal of MEALS){
    const sel = state.diet.meals[meal.id];
    if(!sel || !sel.optId) continue;
    const o = MEAL_OPTIONS[meal.id].find(x=>x.id===sel.optId);
    const t = recipeTotals(o.recipe, sel.mult||1);
    kcal += t.kcal; p += t.p; c += t.c; f += t.f;
  }
  return {kcal, p, c, f};
}
function renderDietTotals(){
  const tgt = computeDietTargets();
  const tot = dietDayTotals();
  const kcalPct = clamp((tot.kcal / tgt.kcal)*100, 0, 200);
  $("#kcalBar").style.width = `${Math.min(100,kcalPct)}%`;
  $("#kcalLine").textContent = `${Math.round(tot.kcal)} / ${tgt.kcal} kcal`;
  const pPct = tgt.prot ? (tot.p/tgt.prot) : 0;
  $("#macroBar").style.width = `${Math.min(100, clamp(pPct*100,0,200))}%`;
  $("#macroLine").textContent = `${Math.round(tot.p)}/${tgt.prot} P • ${Math.round(tot.c)}/${tgt.carbs} C • ${Math.round(tot.f)}/${tgt.fat} G`;
  // Pillar diet: mark if at least 1 meal selected and protein >= 70% and kcal within +15%
  const any = tot.kcal>0;
  const okProt = tot.p >= tgt.prot*0.7;
  const okKcal = tot.kcal <= tgt.kcal*1.15;
  setPillar("diet", any && okProt && okKcal);
}

/* Diet history for undo */
function pushDietHistory(){
  // store snapshot for undo, keep last 20
  const snap = JSON.stringify(state.diet.meals);
  state.diet.history.push(snap);
  if(state.diet.history.length>20) state.diet.history.shift();
}
function dietUndo(){
  if(!state.diet.history.length) return flashStatus("Nada para desfazer.");
  const snap = state.diet.history.pop();
  try{
    state.diet.meals = JSON.parse(snap);
    saveState();
    renderDiet();
    renderDietTotals();
    flashStatus("Desfeito.");
  }catch(e){}
}

/* Training */
const EXERCISES = [
  {id:"sq", name:"Agachamento", type:"composto"},
  {id:"bp", name:"Supino", type:"composto"},
  {id:"dl", name:"Terra", type:"composto"},
  {id:"ohp", name:"Desenvolvimento", type:"composto"},
  {id:"row", name:"Remada", type:"composto"},
  {id:"pull", name:"Barra fixa", type:"peso"},
  {id:"curl", name:"Rosca", type:"isolador"},
  {id:"triceps", name:"Tríceps", type:"isolador"},
  {id:"legpress", name:"Leg press", type:"composto"},
  {id:"rdl", name:"Stiff/RDL", type:"composto"},
];

function renderTrain(){
  $("#trainModeLine").textContent = `Plano: ${state.trainPlan} • Hoje: ${state.train.todaySets.length} sets`;
  const sel = $("#exerciseSelect");
  sel.innerHTML = "";
  for(const ex of EXERCISES){
    const o = document.createElement("option");
    o.value = ex.id; o.textContent = ex.name;
    sel.appendChild(o);
  }
  renderTodaySets();
  renderStrengthRel();
  // pillar train is ok if >=3 sets OR marked done
  setPillar("train", state.train.todaySets.length>=3 || state.train.doneToday);
}

function addSet(){
  const exId = $("#exerciseSelect").value;
  const ex = EXERCISES.find(x=>x.id===exId);
  const w = Number(String($("#setWeight").value).replace(",",".")) || 0;
  const r = Number($("#setReps").value) || 0;
  if(!exId || r<=0) return flashStatus("Escolha exercício e reps.");
  const entry = {ts: Date.now(), exId, exName: ex.name, weight: w, reps: r, date: todayISO()};
  state.train.todaySets.push(entry);
  saveState();
  $("#setReps").value = "";
  flashStatus("Set registrado.");
  renderTrain();
  addXP(10, "set");
}

function renderTodaySets(){
  const wrap = $("#todaySets");
  const today = todayISO();
  const items = state.train.todaySets.filter(x=>x.date===today);
  wrap.innerHTML = "";
  if(!items.length){ wrap.innerHTML = `<div class="small muted">Sem sets hoje.</div>`; return;}
  for(const it of items.slice().reverse()){
    const row = document.createElement("div");
    row.className = "item";
    row.innerHTML = `<div><b>${it.exName}</b> • ${it.weight}kg × ${it.reps}</div>
      <div class="right"><button class="btn danger" data-ts="${it.ts}">X</button></div>`;
    row.querySelector("button").addEventListener("click", ()=>{
      state.train.todaySets = state.train.todaySets.filter(x=>x.ts!==it.ts);
      saveState();
      renderTrain();
    });
    wrap.appendChild(row);
  }
}

function renderStrengthRel(){
  const w = Number(state.profile.weight)||86;
  const today = todayISO();
  const best = {};
  for(const it of state.train.todaySets.filter(x=>x.date===today)){
    best[it.exId] = Math.max(best[it.exId]||0, it.weight);
  }
  const squat = best["sq"]||0, bench=best["bp"]||0, dead=best["dl"]||0;
  const fmt = (x)=> x? (x/w).toFixed(2)+"x BW":"—";
  $("#strengthRel").textContent =
    `Agachamento: ${squat}kg (${fmt(squat)}) • Supino: ${bench}kg (${fmt(bench)}) • Terra: ${dead}kg (${fmt(dead)})`;
}

function trainMinimum(){
  // add 3 dummy sets for adherence (user can replace later)
  const today = todayISO();
  if(state.train.todaySets.filter(x=>x.date===today).length>=3) return;
  const entry = {ts:Date.now(), exId:"pull", exName:"Barra fixa", weight:0, reps:5, date:today};
  state.train.todaySets.push(entry, {...entry, ts:Date.now()+1}, {...entry, ts:Date.now()+2});
  saveState();
  renderTrain();
  addXP(30, "mínimo treino");
}
function trainDone(){
  state.train.doneToday = true;
  saveState();
  setPillar("train", true);
  addXP(80, "treino");
  flashStatus("Treino concluído.");
}

/* Study */
let timerInterval = null;

function renderStudy(){
  // populate subjects
  const sel = $("#studySubject");
  sel.innerHTML = "";
  for(const s of state.study.subjectList){
    const o=document.createElement("option"); o.value=s; o.textContent=s; sel.appendChild(o);
  }
  sel.value = state.study.timer.subject || state.study.subjectList[0];
  $("#studyTodayLine").textContent = `Hoje: ${state.study.todayMinutes} min`;
  renderTimer();
  setPillar("study", state.study.todayMinutes>=25); // minimum 25 min
}

function setTimerPreset(min){
  state.study.timer.preset = min;
  state.study.timer.totalSec = min*60;
  state.study.timer.elapsedSec = 0;
  state.study.timer.running = false;
  state.study.timer.startedAt = 0;
  saveState();
  renderTimer();
}

function renderTimer(){
  const t = state.study.timer;
  const rem = Math.max(0, (t.totalSec||t.preset*60) - (t.elapsedSec||0));
  $("#timerText").textContent = secToMMSS(rem);
  const pct = (t.totalSec? (t.elapsedSec/t.totalSec):0);
  const deg = clamp(pct*360,0,360);
  $("#timerFill").style.background = `conic-gradient(var(--fg) ${deg}deg, #000 ${deg}deg)`;
}

function secToMMSS(s){
  const mm = Math.floor(s/60);
  const ss = s%60;
  return String(mm).padStart(2,"0")+":"+String(ss).padStart(2,"0");
}
function timerStart(){
  const t = state.study.timer;
  if(t.running) return;
  t.subject = $("#studySubject").value;
  t.totalSec = (t.totalSec||t.preset*60);
  t.running = true;
  t.startedAt = Date.now();
  saveState();
  if(timerInterval) clearInterval(timerInterval);
  timerInterval = setInterval(()=>{
    if(!state.study.timer.running) return;
    state.study.timer.elapsedSec += 1;
    if(state.study.timer.elapsedSec >= state.study.timer.totalSec){
      timerComplete(true);
    }
    renderTimer();
  },1000);
  flashStatus("Timer iniciado.");
}
function timerAbandon(){
  const t = state.study.timer;
  if(!t.running && (t.elapsedSec||0)===0) return;
  t.running = false;
  saveState();
  if(timerInterval) clearInterval(timerInterval);
  addIntegrity(-5, "abandono estudo");
  flashStatus("Abandonado.");
  // reset
  t.elapsedSec = 0;
  t.totalSec = t.preset*60;
  saveState();
  renderStudy();
}
function timerComplete(auto=false){
  const t = state.study.timer;
  t.running = false;
  if(timerInterval) clearInterval(timerInterval);
  const mins = Math.round((t.totalSec||t.preset*60)/60);
  state.study.todayMinutes += mins;
  addXP(60 + mins, "estudo");
  flashStatus(auto ? "Timer concluído." : "Concluído.");
  // reset timer
  t.elapsedSec = 0;
  t.totalSec = t.preset*60;
  saveState();
  renderStudy();
}

/* Bible */
const BIBLE_TOTAL_CHAPTERS = 1189; // common count
function bibleProgress(){
  const done = new Set(state.bible.doneDays || []);
  const days = done.size;
  const chaptersPerDay = 3;
  const chaptersDone = Math.min(BIBLE_TOTAL_CHAPTERS, days*chaptersPerDay);
  const pct = Math.round((chaptersDone/BIBLE_TOTAL_CHAPTERS)*100);
  return {days, chaptersDone, pct};
}
function renderBible(){
  const p = bibleProgress();
  $("#bibleLine").textContent = `Hoje: 3 capítulos (contínuo) • Dias marcados: ${p.days}`;
  $("#bibleBar").style.width = `${p.pct}%`;
  $("#biblePct").textContent = `${p.pct}% (≈ ${p.chaptersDone}/${BIBLE_TOTAL_CHAPTERS} capítulos)`;
  setPillar("bible", (state.bible.doneDays||[]).includes(todayISO()));
}
function bibleDone(){
  const d = todayISO();
  if(!(state.bible.doneDays||[]).includes(d)){
    state.bible.doneDays.push(d);
    saveState();
    addXP(40, "bíblia");
  }
  renderBible();
}
function bibleUndo(){
  const d = todayISO();
  state.bible.doneDays = (state.bible.doneDays||[]).filter(x=>x!==d);
  saveState();
  renderBible();
}

/* Weight logging + adaptive cutting */
function addWeight(){
  const w = Number(String($("#weightInput").value).replace(",",".")) || 0;
  if(w<=0) return flashStatus("Peso inválido.");
  const d = todayISO();
  state.weights = (state.weights||[]).filter(x=>x.date!==d);
  state.weights.push({date:d, weight:w});
  state.weights.sort((a,b)=>a.date.localeCompare(b.date));
  // update profile current weight
  state.profile.weight = w;
  saveState();
  $("#weightInput").value = "";
  renderWeights();
  renderDiet();
  flashStatus("Peso registrado.");
}

function movingAvg(arr){
  if(!arr.length) return 0;
  return arr.reduce((a,b)=>a+b,0)/arr.length;
}
function lastNDaysWeights(n=7){
  const list = (state.weights||[]).slice().sort((a,b)=>a.date.localeCompare(b.date));
  const last = list.slice(-n);
  return last;
}
function computeWeeklyChange(){
  const list = (state.weights||[]).slice().sort((a,b)=>a.date.localeCompare(b.date));
  if(list.length < 7) return null;
  const last7 = list.slice(-7);
  const prev7 = list.slice(-14,-7);
  if(prev7.length < 7) return null;
  const avg1 = movingAvg(prev7.map(x=>x.weight));
  const avg2 = movingAvg(last7.map(x=>x.weight));
  const change = avg2 - avg1; // negative means lost
  const pct = (change/avg1)*100;
  return {avgPrev:avg1, avgNow:avg2, change, pct};
}
function applyAdaptiveAdjustment(){
  // runs when we have >=14 days data
  const ch = computeWeeklyChange();
  if(!ch) return {applied:false, reason:"Precisa de 14 dias de dados."};
  const lossPct = -ch.pct; // positive if losing
  // Only auto-adjust when kcal is auto (no manual override)
  const manual = String(state.cutting.kcalManual||"").trim();
  if(manual) return {applied:false, reason:"Meta manual ativa. Ajuste automático pausado."};
  let adj = 0;
  if(lossPct < 0.3) adj = -150;
  else if(lossPct > 1.0) adj = +100;
  else adj = 0;

  // store bias as "kcalBias" (not in defaults old). We'll add if not exist
  if(state.cutting.kcalBias==null) state.cutting.kcalBias = 0;
  state.cutting.kcalBias += adj;
  // clamp bias to reasonable range
  state.cutting.kcalBias = clamp(state.cutting.kcalBias, -800, 400);
  saveState();
  return {applied:true, adj, lossPct, ch};
}
function computeDietTargetsWithBias(){
  const base = computeDietTargets();
  const bias = Number(state.cutting.kcalBias||0);
  const manual = String(state.cutting.kcalManual||"").trim();
  if(!manual){
    base.kcal = Math.max(1200, base.kcal + bias);
    // recompute carbs with updated kcal
    const kcalFromPF = base.prot*4 + base.fat*9;
    base.carbs = Math.max(0, Math.round((base.kcal - kcalFromPF)/4));
  }
  base.kcalBias = bias;
  return base;
}
// override computeDietTargets used in UI: use bias
const _computeDietTargets = computeDietTargets;
computeDietTargets = computeDietTargetsWithBias;

function renderWeights(){
  const tdee = estimateTDEE();
  const tgt = computeDietTargets();
  $("#cutLine").textContent = `TDEE~${tdee} • Meta kcal ${tgt.kcal} (bias ${tgt.kcalBias||0}) • Modo ${state.cutting.mode}`;
  const ch = computeWeeklyChange();
  if(ch){
    $("#trendLine").textContent = `Média -7d: ${ch.avgPrev.toFixed(2)}kg → Média atual: ${ch.avgNow.toFixed(2)}kg | Δ ${ch.change.toFixed(2)}kg (${ch.pct.toFixed(2)}%)`;
  } else {
    $("#trendLine").textContent = "Sem dados suficientes para tendência (precisa 14 dias).";
  }
  const wrap = $("#weightList");
  wrap.innerHTML = "";
  const list = (state.weights||[]).slice().sort((a,b)=>b.date.localeCompare(a.date));
  if(!list.length){ wrap.innerHTML = `<div class="small muted">Sem registros.</div>`; return;}
  for(const it of list){
    const row = document.createElement("div");
    row.className="item";
    row.innerHTML = `<div><b>${it.date}</b> • ${it.weight} kg</div>
      <div class="right"><button class="btn danger">X</button></div>`;
    row.querySelector("button").addEventListener("click", ()=>{
      state.weights = state.weights.filter(x=>x.date!==it.date);
      saveState();
      renderWeights();
      renderDiet();
    });
    wrap.appendChild(row);
  }
}

function maybeAutoAdjustDaily(){
  // run once per day
  const d = todayISO();
  if(state.lastAutoAdjust === d) return;
  const res = applyAdaptiveAdjustment();
  state.lastAutoAdjust = d;
  saveState();
  if(res.applied && res.adj){
    flashStatus(`Ajuste auto: ${res.adj} kcal (perda ${res.lossPct.toFixed(2)}%/sem)`);
  }
}

/* Report */
function buildReport(){
  const d = todayISO();
  const tgt = computeDietTargets();
  const tot = dietDayTotals();
  const p = bibleProgress();
  const mission = missionForNow();
  const w = (state.weights||[]).slice().sort((a,b)=>b.date.localeCompare(a.date))[0]?.weight;
  const setsToday = state.train.todaySets.filter(x=>x.date===d).length;
  const lines = [];
  lines.push(`ASCENSÃO OS PRIME — RELATÓRIO (${d})`);
  lines.push(`Missão do momento: ${mission.label}`);
  lines.push(`Nível ${levelFromXP(state.xp)} | XP ${state.xp} | Rank ${rankFromXP(state.xp)} | Streak ${state.streak} | Integridade ${state.integrity}`);
  lines.push(`Peso atual: ${w? (w+" kg"):"(sem registro)"} | Meta 10% BF: ~72 kg (estimativa)`);
  lines.push(`Pilares: Proto=${state.pillars.proto?"OK":"—"} | Dieta=${state.pillars.diet?"OK":"—"} | Treino=${state.pillars.train?"OK":"—"} | Estudo=${state.pillars.study?"OK":"—"} | Bíblia=${state.pillars.bible?"OK":"—"}`);
  lines.push(`Dieta: Meta ${tgt.kcal} kcal (bias ${tgt.kcalBias||0}) | Consumido ${Math.round(tot.kcal)} kcal | P ${Math.round(tot.p)}/${tgt.prot} • C ${Math.round(tot.c)}/${tgt.carbs} • G ${Math.round(tot.f)}/${tgt.fat}`);
  lines.push(`Treino: sets hoje = ${setsToday} | plano=${state.trainPlan}`);
  lines.push(`Estudo: ${state.study.todayMinutes} min`);
  lines.push(`Bíblia: dias marcados ${p.days} | progresso ≈ ${p.pct}%`);
  lines.push(`Observações: (adicione se quiser)`);
  return lines.join("\n");
}
function openReport(){
  $("#reportText").value = buildReport();
  $("#modalReport").classList.remove("hidden");
}
function closeReport(){ $("#modalReport").classList.add("hidden"); }
function copyReport(){
  const t = $("#reportText").value;
  navigator.clipboard?.writeText(t).then(()=>flashStatus("Copiado."), ()=>flashStatus("Não foi possível copiar."));
}
function downloadReport(){
  const t = $("#reportText").value;
  const blob = new Blob([t], {type:"text/plain;charset=utf-8"});
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `ascensao-relatorio-${todayISO()}.txt`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href), 2000);
}

/* Tabs + strict */
function showTab(tab){
  const strict = (String(state.strictMode) === "1") || (state.strictMode===true);
  if(strict){
    const now = missionForNow().id;
    const allowed = new Set(["dash","config","log"]);
    // map mission to tabs
    if(now==="proto") allowed.add("dash");
    if(now==="study") allowed.add("study");
    if(now==="train") allowed.add("train");
    if(now==="bible") allowed.add("bible");
    // diet is allowed in windows service/train/evening by default
    if(["service","train","bible"].includes(now)) allowed.add("diet");
    if(!allowed.has(tab)){
      addIntegrity(-2, "modo estrito");
      flashStatus("Modo estrito: volta pra missão.");
      tab = now==="study"?"study": now==="train"?"train": now==="bible"?"bible":"dash";
    }
  }
  $$(".tab").forEach(b=>b.classList.toggle("active", b.dataset.tab===tab));
  $$(".tabpane").forEach(p=>p.classList.add("hidden"));
  $("#tab_"+tab).classList.remove("hidden");
}

/* Config */
function renderConfig(){
  $("#cfgWeight").value = state.profile.weight;
  $("#cfgHeight").value = state.profile.heightCm;
  $("#cfgBF").value = state.profile.bf;
  $("#cfgSex").value = state.profile.sex;
  $("#cfgAct").value = String(state.profile.act);
  $("#cfgCut").value = state.cutting.mode;
  $("#cfgKcalManual").value = state.cutting.kcalManual || "";
  $("#cfgTrainPlan").value = state.trainPlan;
  $("#cfgTheme").value = state.theme || "atari";
  $("#cfgStrict").value = (String(state.strictMode)==="1" || state.strictMode===true) ? "1" : "0";
  $("#cfgWake").value = state.schedule.wake;
  $("#cfgSleep").value = state.schedule.sleep;
}

function applyConfigFromUI(){
  state.profile.weight = Number(String($("#cfgWeight").value).replace(",",".")) || state.profile.weight;
  state.profile.heightCm = Number($("#cfgHeight").value) || state.profile.heightCm;
  state.profile.bf = Number(String($("#cfgBF").value).replace(",",".")) || state.profile.bf;
  state.profile.sex = $("#cfgSex").value;
  state.profile.act = Number($("#cfgAct").value) || state.profile.act;
  state.cutting.mode = $("#cfgCut").value;
  state.cutting.kcalManual = String($("#cfgKcalManual").value||"").trim();
  state.trainPlan = $("#cfgTrainPlan").value;
  state.theme = $("#cfgTheme").value;
  state.strictMode = $("#cfgStrict").value === "1";
  state.schedule.wake = String($("#cfgWake").value||"").trim() || state.schedule.wake;
  state.schedule.sleep = String($("#cfgSleep").value||"").trim() || state.schedule.sleep;

  // if manual kcal turned on, keep bias but it's ignored
  saveState();
  applyTheme();
  renderAll();
  flashStatus("Config aplicada.");
}

function applyTheme(){
  document.documentElement.style.setProperty("--fg", state.theme==="clean" ? "#7cffd2" : "#00ff66");
  document.documentElement.style.setProperty("--panel", state.theme==="clean" ? "#06151a" : "#04120a");
  document.documentElement.style.setProperty("--panel2", state.theme==="clean" ? "#031014" : "#021008");
  $("#crt").style.opacity = state.theme==="atari" ? ".55" : ".15";
}

/* Music (IndexedDB) */
let audio = new Audio();
audio.loop = true;
audio.volume = 0.25;

function idb(){
  return new Promise((resolve,reject)=>{
    const req = indexedDB.open("ascensao_music_db", 1);
    req.onupgradeneeded = ()=>{ req.result.createObjectStore("files"); };
    req.onsuccess = ()=>resolve(req.result);
    req.onerror = ()=>reject(req.error);
  });
}
async function saveMusicBlob(blob){
  const db = await idb();
  return new Promise((resolve,reject)=>{
    const tx = db.transaction("files","readwrite");
    tx.objectStore("files").put(blob, "bgm");
    tx.oncomplete = ()=>resolve();
    tx.onerror = ()=>reject(tx.error);
  });
}
async function loadMusicBlob(){
  const db = await idb();
  return new Promise((resolve,reject)=>{
    const tx = db.transaction("files","readonly");
    const req = tx.objectStore("files").get("bgm");
    req.onsuccess = ()=>resolve(req.result || null);
    req.onerror = ()=>reject(req.error);
  });
}
async function playSavedMusic(){
  const blob = await loadMusicBlob();
  if(!blob) return flashStatus("Sem música salva.");
  const url = URL.createObjectURL(blob);
  audio.src = url;
  audio.play().then(()=>flashStatus("Música tocando."), ()=>flashStatus("Toque bloqueado. Aperte play após interagir."));
}
async function handleMusicLoad(){
  const f = $("#musicFile").files?.[0];
  if(!f) return flashStatus("Selecione um áudio.");
  const blob = await f.slice(0, f.size).arrayBuffer().then(b=>new Blob([b],{type:f.type||"audio/mpeg"}));
  await saveMusicBlob(blob);
  flashStatus("Música salva localmente.");
  await playSavedMusic();
}

/* Day / streak */
function newDayIfNeeded(){
  const d = todayISO();
  if(state.lastDay === d) return;
  // evaluate yesterday streak
  if(state.lastDay){
    const ok = Object.values(state.pillars).filter(Boolean).length >= 3; // mínimo viável simplificado
    if(ok) state.streak = (state.streak||0) + 1;
    else state.streak = 0;
  }
  // reset daily flags
  state.pillars = {proto:false, diet:false, train:false, study:false, bible:false};
  state.diet.locked = false;
  state.diet.history = [];
  state.diet.meals = {};
  state.train.doneToday = false;
  // keep sets history but mark by date; no reset
  state.study.todayMinutes = 0;
  state.lastDay = d;

  // advance campaign day (max 90)
  const elapsed = daysBetween(state.startedOn, d) + 1;
  state.dayIndex = clamp(elapsed, 1, 90);

  saveState();
}

function daysBetween(a,b){
  const da = new Date(a+"T00:00:00");
  const db = new Date(b+"T00:00:00");
  return Math.round((db-da)/(1000*60*60*24));
}

function renderHUD(){
  $("#hudLevel").textContent = levelFromXP(state.xp);
  $("#hudXP").textContent = state.xp;
  $("#hudRank").textContent = rankFromXP(state.xp);
  $("#hudStreak").textContent = state.streak || 0;
  $("#hudIntegrity").textContent = state.integrity;
}

function renderPillars(){
  const map = {proto:"#p_proto", diet:"#p_diet", train:"#p_train", study:"#p_study", bible:"#p_bible"};
  for(const k of Object.keys(map)){
    const el = $(map[k]);
    el.classList.toggle("ok", !!state.pillars[k]);
    el.classList.toggle("bad", !state.pillars[k]);
  }
}

function renderDayProgress(){
  const pct = dayProgressPct();
  $("#dayBar").style.width = pct+"%";
  $("#dayPct").textContent = pct+"%";
  $("#campBar").style.width = Math.round((state.dayIndex/90)*100)+"%";
  $("#campDay").textContent = `Dia ${state.dayIndex}/90`;
  $("#missionNow").textContent = missionForNow().label;
}

/* Start + wiring */
function bind(){
  $("#btnStart").addEventListener("click", ()=>{
    $("#screenStart").classList.add("hidden");
    $("#screenMain").classList.remove("hidden");
    flashStatus("Bem-vindo. Executa a missão.");
  });

  $$(".tab").forEach(b=>b.addEventListener("click", ()=>{
    showTab(b.dataset.tab);
  }));

  $("#btnExecuteNow").addEventListener("click", ()=>{
    const m = missionForNow().id;
    if(m==="study") showTab("study");
    else if(m==="train") showTab("train");
    else if(m==="bible") showTab("bible");
    else showTab("dash");
  });

  $("#xpSmall").addEventListener("click", ()=>addXP(25,"teste"));
  $("#xpMed").addEventListener("click", ()=>addXP(75,"teste"));
  $("#penalty").addEventListener("click", ()=>addIntegrity(-10,"teste"));

  $("#btnDietUndo").addEventListener("click", dietUndo);
  $("#btnDietLock").addEventListener("click", ()=>{
    state.diet.locked = !state.diet.locked;
    saveState();
    renderDiet();
    flashStatus(state.diet.locked ? "Dieta travada." : "Dieta destravada.");
  });

  // training weight buttons
  $$("#tab_train .btn[data-w]").forEach(btn=>{
    btn.addEventListener("click", ()=>{
      const inc = Number(btn.dataset.w)||0;
      const cur = Number(String($("#setWeight").value).replace(",",".")) || 0;
      $("#setWeight").value = (cur + inc).toString();
    });
  });
  $("#btnAddSet").addEventListener("click", addSet);
  $("#btnTrainMin").addEventListener("click", trainMinimum);
  $("#btnTrainDone").addEventListener("click", trainDone);
  $("#btnClearTodaySets").addEventListener("click", ()=>{
    const d = todayISO();
    state.train.todaySets = state.train.todaySets.filter(x=>x.date!==d);
    state.train.doneToday=false;
    saveState();
    renderTrain();
  });

  // study presets
  $("#t25").addEventListener("click", ()=>setTimerPreset(25));
  $("#t50").addEventListener("click", ()=>setTimerPreset(50));
  $("#t90").addEventListener("click", ()=>setTimerPreset(90));
  $("#btnTimerStart").addEventListener("click", timerStart);
  $("#btnTimerStop").addEventListener("click", timerAbandon);
  $("#btnTimerDone").addEventListener("click", ()=>timerComplete(false));
  $("#studySubject").addEventListener("change", ()=>{
    state.study.timer.subject = $("#studySubject").value;
    saveState();
  });

  $("#btnBibleDone").addEventListener("click", bibleDone);
  $("#btnBibleUndo").addEventListener("click", bibleUndo);

  $("#btnAddWeight").addEventListener("click", addWeight);
  $("#btnClearWeights").addEventListener("click", ()=>{
    state.weights = [];
    state.cutting.kcalBias = 0;
    saveState();
    renderWeights();
    renderDiet();
  });

  // config live apply on change
  $$("#tab_config input, #tab_config select").forEach(el=>{
    el.addEventListener("change", applyConfigFromUI);
  });

  $("#btnExport").addEventListener("click", ()=>{
    const blob = new Blob([JSON.stringify(state,null,2)],{type:"application/json"});
    const a=document.createElement("a");
    a.href=URL.createObjectURL(blob);
    a.download=`ascensao-backup-${todayISO()}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href),2000);
  });
  $("#btnImport").addEventListener("click", async ()=>{
    const inp = document.createElement("input");
    inp.type="file"; inp.accept="application/json";
    inp.onchange = async ()=>{
      const f = inp.files?.[0];
      if(!f) return;
      const txt = await f.text();
      try{
        const obj = JSON.parse(txt);
        state = structuredClone(DEFAULTS);
        deepMerge(state, obj);
        state.version = DEFAULTS.version;
        saveState();
        applyTheme();
        renderAll();
        flashStatus("Importado.");
      }catch(e){
        flashStatus("Falha ao importar.");
      }
    };
    inp.click();
  });
  $("#btnFactory").addEventListener("click", ()=>{
    if(!confirm("Reset total?")) return;
    state = structuredClone(DEFAULTS);
    saveState();
    applyTheme();
    renderAll();
    flashStatus("Reset completo.");
  });

  $("#btnReport").addEventListener("click", openReport);
  $("#btnCloseReport").addEventListener("click", closeReport);
  $("#btnCopyReport").addEventListener("click", copyReport);
  $("#btnDownloadReport").addEventListener("click", downloadReport);

  $("#btnMusicLoad").addEventListener("click", handleMusicLoad);
  $("#btnMusicStop").addEventListener("click", ()=>{
    audio.pause();
    flashStatus("Música parada.");
  });
}

function renderAll(){
  renderHUD();
  renderPillars();
  renderDayProgress();
  renderDiet();
  renderTrain();
  renderStudy();
  renderBible();
  renderWeights();
  renderConfig();
}

function init(){
  newDayIfNeeded();
  applyTheme();
  bind();
  renderAll();
  showTab("dash");
  // auto adjust once per day if enough data
  maybeAutoAdjustDaily();
  // update mission label every minute
  setInterval(()=>renderDayProgress(), 60*1000);
  // attempt to load saved music silently (won't autoplay on iOS without gesture)
  loadMusicBlob().then(b=>{
    if(b) flashStatus("Música salva: carregue e aperte play.");
  }).catch(()=>{});
}

init();
