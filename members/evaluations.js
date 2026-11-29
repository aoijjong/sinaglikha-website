/*
  SINAGLIKHA Performance Management System: evaluation forms and employee evaluations.
  Total Rewards (and the Administrator) create the evaluation forms on a page in the style of Google Forms.
  Each form is for one category, and for one department (a Manager form must have one):
    Self      every employee fills it in about themselves, on their dashboard
    Peer      any employee may fill it in about the teammates of their own department, picked from a list
    Manager   the Senior Managers of the form's department fill it in about the employees of that department,
              one employee after another on a page each (the team evaluation, openTeam)
  Every Senior Manager can read manager evaluations; each edits only their own. Self and peer answers are
  read by Total Rewards and the Administrator only. A form is copied into an evaluation when it starts, so
  editing a form later never changes an evaluation already written. An employee's department is set in the
  Employee Directory; the database refuses a manager evaluation across departments (supabase/phase10.sql).
  A spreadsheet (CSV) of the evaluations can be downloaded and one evaluation can be printed or saved as a
  PDF; both are written to the activity log. The database rules in supabase/phase5.sql and phase6.sql
  decide who can do what; this screen only shows it. Opened from the Performance Management System card
  in the Content tab (see content.js). That screen lists only manager evaluations of employees. Every
  evaluation, by category (manager, self, peer), is also listed in the Records tab under Evaluation Results,
  which opens this module in its results mode (openResults).
*/
(function () {
  'use strict';

  var app = window.MembersApp;
  if (!app) return;

  var sb = app.sb, state = app.state, esc = app.esc, toast = app.toast, ask = app.ask, logAction = app.logAction;
  var I = window.SngIcon, IB = window.SngIconButton, F = window.SngEvalForm;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  /* The six kinds of evaluation, named and described as in the Performance Evaluation plan. `title` and `desc` are what a new form of that
     kind starts with; `group` is the set it belongs to. `name` is the short label on the Records tabs. */
  var GROUPS = [
    ['likhain', 'Performance Evaluation for Likhains'],
    ['sm', 'Performance Evaluation for Senior Managers']
  ];
  var CATS = {
    self: { group: 'likhain', name: 'Self', long: 'Self-Assessment', title: 'Self-Assessment',
      desc: "A Likhain's reflection on their accomplishments, challenges, learnings, and priorities for the cycle.",
      who: "A Likhain's reflection on their accomplishments, challenges, learnings, and priorities for the cycle." },
    peer: { group: 'likhain', name: 'Peer', long: 'Peer-to-Peer Evaluation', title: 'Peer-to-Peer Evaluation',
      desc: "A Likhain's evaluation of a fellow Likhain's collaboration, communication, and work output.",
      who: "A Likhain's evaluation of a fellow Likhain's collaboration, communication, and work output." },
    manager: { group: 'likhain', name: 'Manager', long: 'Manager Evaluation', title: 'Manager Evaluation',
      desc: "A Senior Manager's evaluation of a Direct Report's performance, growth, and alignment with department's goals.",
      who: "A Senior Manager's evaluation of a Direct Report's performance, growth, and alignment with department's goals." },
    sm_self: { group: 'sm', name: 'SM Self', long: 'Self Assessment (Senior Manager)', title: 'Self Assessment',
      desc: "An SM's self-evaluation of their performance, accomplishments, challenges, and priorities for the cycle.",
      who: "An SM's self-evaluation of their performance, accomplishments, challenges, and priorities for the cycle." },
    upward: { group: 'sm', name: 'Direct Reports', long: "Direct Report's Evaluation", title: "Direct Report's Evaluation",
      desc: "Direct Reports' evaluation of their SM's leadership, support, communication, and team management.",
      who: "Direct Reports' evaluation of their SM's leadership, support, communication, and team management." },
    director: { group: 'sm', name: 'HR Director', long: "HR Director's Evaluation", title: "HR Director's Evaluation",
      desc: "The HR Director's evaluation of SINAGLIKHA's SMs based on role execution, leadership standards, and organizational alignment.",
      who: "The HR Director's evaluation of SINAGLIKHA's SMs based on role execution, leadership standards, and organizational alignment." }
  };
  var SM_CATS = ['sm_self', 'upward', 'director'];   // evaluations OF Senior Managers: the person evaluated is an account, not an employee
  var COLS = 'id,employee_id,subject_profile_id,scorecard_id,scorecard_title,period,scale_max,criteria,overall_comment,status,category,evaluator_id,evaluator_employee_id,evaluator_name,finalized_at,created_at,updated_at';
  var ev = { box: null, ctx: null, mode: 'pms', view: 'list', tab: 'evals', cat: 'manager', cards: [], rows: [], people: [], sms: [], failed: false, q: '', cur: null, card: null, dept: '' };
  var bd = null;   // the form being built
  var tm = null;   // the team evaluation in progress: { card, people, rows, i, qs, over, final, dirty, summary }
  function depts() { return app.depts || {}; }
  function deptName(k) { return k ? depts()[k] || k : ''; }
  function myDept() { return state.profile && state.profile.department ? state.profile.department : ''; }
  /* a person's profile photo (a small JPEG kept with their account), or their initials when they have none */
  function photoOf(p) {
    return p && typeof p.avatar === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/.test(p.avatar) ? p.avatar : '';
  }
  function picHtml(p) {
    var src = photoOf(p);
    return src ? '<img src="' + src + '" alt="">' : esc(initialsOf(p.full_name));
  }
  function initialsOf(name) {
    var w = String(name || '').trim().split(/\s+/).filter(Boolean);
    return ((w[0] ? Array.from(w[0])[0] : '?') + (w.length > 1 ? Array.from(w[w.length - 1])[0] : '')).toUpperCase();
  }

  function canBuild() { return !!(state.isAdmin || (state.profile && state.profile.department === 'rewards')); }
  function myId() { return state.session && state.session.user ? state.session.user.id : null; }
  function newId() {
    return window.crypto && crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }
  function person(id) {
    return ev.people.filter(function (p) { return p.id === id; })[0] || ev.sms.filter(function (p) { return p.id === id; })[0] || null;
  }
  /* who an evaluation is about: an employee, or (for the Senior Manager forms) a Senior Manager's account */
  function subjectId(r) { return r.employee_id || r.subject_profile_id; }
  /* a short tag for the activity log: the employee number, or the Senior Manager's name */
  function tag(p, r) { return p ? p.employee_no || p.full_name : subjectId(r); }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function today() { return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10); }
  function fmtDay(iso) {
    return iso ? new Date(iso).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', year: 'numeric', month: 'short', day: 'numeric' }) : '';
  }
  function fmtDate(d) { return d ? fmtDay(d + 'T00:00:00+08:00') : ''; }
  function busy(text) {
    var b = $('#ev-busy', ev.box);
    if (!b) return;
    b.textContent = text || 'Loading…';
    b.hidden = !text;
  }
  function isOpen(c) { var t = today(); return c.active && (!c.opens_on || c.opens_on <= t) && (!c.closes_on || c.closes_on >= t); }
  function labelFor(card, n) {
    var l = card && Array.isArray(card.labels) ? card.labels[n - 1] : '';
    return l ? String(l) : '';
  }

  /* ---------- data ---------- */
  async function load() {
    busy('Loading…');
    var r = await Promise.all([
      sb.from('scorecards').select('*').order('created_at', { ascending: false }).limit(200),
      sb.from('evaluations').select(COLS).order('updated_at', { ascending: false }).limit(1000),
      sb.rpc('employee_options'),
      sb.rpc('senior_manager_options')
    ]);
    busy('');
    ev.failed = !!(r[0].error || r[1].error);
    ev.cards = r[0].error ? [] : r[0].data || [];
    ev.rows = r[1].error ? [] : r[1].data || [];
    ev.people = r[2].error || !Array.isArray(r[2].data) ? [] : r[2].data;
    // the Senior Managers, who can be the person evaluated (supabase/sm_evaluations.sql); shaped like an employee so one list serves both
    ev.sms = r[3].error || !Array.isArray(r[3].data) ? [] : r[3].data.map(function (x) {
      return { id: x.id, employee_no: '', full_name: x.full_name, position: 'Senior Manager', department: x.department, active: x.active, sm: true, avatar: '' };
    });
    // the photos of the employees this person may evaluate (their own department's; every department for the Administrator), from a
    // function that hands out only those (supabase/evaluation_photos.sql). If it is not there yet, everyone keeps their initials.
    var ep = await sb.rpc('employee_photos_for_evaluation');
    if (!ep.error && Array.isArray(ep.data)) ep.data.forEach(function (x) { var e = ev.people.filter(function (y) { return y.id === x.id; })[0]; if (e) e.avatar = x.avatar || ''; });
    // the Senior Managers' profile photos (the picture column may not exist yet: then everyone keeps their initials)
    if (ev.sms.length) {
      var ph = await sb.from('profiles').select('id,avatar').in('id', ev.sms.map(function (x) { return x.id; })).limit(300);
      if (!ph.error && Array.isArray(ph.data)) ph.data.forEach(function (x) { var s = ev.sms.filter(function (y) { return y.id === x.id; })[0]; if (s) s.avatar = x.avatar || ''; });
    }
  }
  async function reloadAndDraw() { await load(); drawList(); }

  function emptyHtml(icon, title, text) { return '<span class="eic">' + I(icon) + '</span><b>' + title + '</b><p>' + text + '</p>'; }

  /* ---------- the list page ---------- */
  function shellList() {
    var build = canBuild();
    ev.box.innerHTML =
      '<div class="ph">' + IB('back', 'Back to the deliverables', { 'data-a': 'back' }, 'line') +
      '<div class="ph-main"><h2>Performance Management System</h2><p class="sub">Evaluation forms and manager evaluations</p></div></div>' +
      '<p class="sp-note" id="ev-note"></p>' +
      '<div class="ev-bar"><div class="pills" id="ev-tabs" role="group" aria-label="Show">' +
      '<button class="pill" type="button" data-tab="evals" aria-pressed="true">Evaluations</button>' +
      (build ? '<button class="pill" type="button" data-tab="forms" aria-pressed="false">Evaluation forms</button>' : '') + '</div>' +
      '<div class="ph-actions" id="ev-actions"></div></div>' +
      '<div id="ev-team"></div><h3 class="ev-sub" id="ev-sub"></h3>' +
      '<div class="list-card" id="ev-wrap" style="position:relative"><ul class="rows" id="ev-rows"></ul><div class="es" id="ev-empty" hidden></div>' +
      '<div class="busy" id="ev-busy" hidden role="status">Loading…</div></div>';
  }

  /* the same list, opened from the Records tab: the results of one category */
  function shellResults() {
    ev.box.innerHTML =
      '<div class="ev-bar"><p class="fine" id="ev-note" style="margin:0;flex:1 1 260px"></p><div class="ph-actions" id="ev-actions"></div></div>' +
      '<h3 class="ev-sub" id="ev-sub"></h3>' +
      '<div class="list-card" id="ev-wrap" style="position:relative"><ul class="rows" id="ev-rows"></ul><div class="es" id="ev-empty" hidden></div>' +
      '<div class="busy" id="ev-busy" hidden role="status">Loading…</div></div>';
  }

  function drawActions() {
    var a = $('#ev-actions', ev.box);
    var dsel = '<select class="ev-dept" id="ev-dept" aria-label="Show one department"><option value="">All departments</option>' +
      Object.keys(depts()).map(function (k) { return '<option value="' + k + '"' + (ev.dept === k ? ' selected' : '') + '>' + esc(depts()[k]) + '</option>'; }).join('') + '</select>';
    var wire = function () {
      var d = $('#ev-dept', ev.box);
      d.addEventListener('change', function () { ev.dept = d.value; drawList(); });
    };
    if (ev.tab === 'forms') {
      a.innerHTML = dsel + '<button class="btn btn-primary btn-sm" type="button" data-a="new-form">Create new form</button>';
      wire();
      return;
    }
    a.innerHTML = dsel + '<div class="sbox">' + I('search') + '<input id="ev-search" type="search" placeholder="Search" aria-label="Search by employee, form or period" autocomplete="off" value="' + esc(ev.q) + '"></div>' +
      IB('download', 'Download these evaluations as a spreadsheet', { 'data-a': 'export' });
    wire();
    var s = $('#ev-search', ev.box);
    s.addEventListener('input', function () { ev.q = s.value; drawRows(); });
  }

  function drawList() {
    if (ev.mode === 'results') {
      if (!$('#ev-rows', ev.box)) shellResults();
      var c = CATS[ev.cat] || CATS.manager;
      $('#ev-note', ev.box).textContent = ev.cat === 'manager'
        ? 'Manager evaluations of employees, written by the Senior Managers.'
        : ev.cat === 'self' ? 'Self-assessments by the employees.'
        : ev.cat === 'sm_self' ? 'Self-assessments by the Senior Managers. Each Senior Manager reads only their own.'
        : ev.cat === 'upward' ? 'What employees wrote about the Senior Manager of their own department, with the employee\u2019s name. The Senior Manager does not see these.'
        : ev.cat === 'director' ? 'The HR Director\u2019s evaluations of the Senior Managers.' : 'Peer evaluations. The colleague never sees who wrote them.';
      drawHeading();
      drawActions();
      drawRows();
      return;
    }
    if (!$('#ev-tabs', ev.box)) shellList();
    Array.prototype.forEach.call(ev.box.querySelectorAll('[data-tab]'), function (b) { b.setAttribute('aria-pressed', String(b.dataset.tab === ev.tab)); });
    $('#ev-note', ev.box).textContent = ev.tab === 'forms'
      ? 'Total Rewards builds the forms, one per department.'
      : 'Managers evaluate their own department. Employees never see these.';
    $('#ev-team', ev.box).hidden = ev.tab !== 'evals';
    drawHeading();
    drawTeamPanel();
    drawActions();
    drawRows();
  }

  /* ---------- the team panel: one card for each open form of your department, with how far along you are ---------- */
  function usableForms() {
    return ev.cards.filter(function (c) {
      if (!isOpen(c)) return false;
      if (c.category === 'manager') return c.department && (state.isAdmin || c.department === myDept()) && (!ev.dept || c.department === ev.dept);
      if (c.category === 'sm_self') return !state.isAdmin && (!c.department || c.department === myDept());   // a Senior Manager's own
      if (c.category === 'director') return !!state.isAdmin;                                                  // the HR Director / Administrator
      return false;
    });
  }
  function teamOf(c) {
    if (c.category === 'director') return ev.sms.filter(function (x) { return x.active; }).sort(function (a, z) { return a.full_name.localeCompare(z.full_name); });
    if (c.category === 'sm_self') return ev.sms.filter(function (x) { return x.id === myId(); });
    return ev.people.filter(function (x) { return x.active && x.department === c.department; })
      .sort(function (a, z) { return a.full_name.localeCompare(z.full_name); });
  }
  function myRowsFor(c) {
    return ev.rows.filter(function (r) { return r.category === c.category && r.scorecard_id === c.id && r.period === c.period && r.evaluator_id === myId(); });
  }
  /* the words around a form: who it is about */
  function aboutWho(c) { return c.category === 'director' ? 'Senior Manager' : c.category === 'sm_self' ? 'Yourself' : 'Employee'; }
  function teamMeta(c) { return c.category === 'director' ? 'All Senior Managers' : c.category === 'sm_self' ? 'About yourself' : deptName(c.department); }
  function drawTeamPanel() {
    var box = $('#ev-team', ev.box);
    if (!box || ev.mode !== 'pms') return;
    if (ev.failed) { box.innerHTML = ''; return; }
    var forms = usableForms();
    if (!forms.length) {
      var why = !state.isAdmin && !myDept()
        ? 'Your account has no department yet, so there are no teams to evaluate. The Administrator sets it in the Accounts tab.'
        : !state.isAdmin && ev.dept && ev.dept !== myDept()
          ? 'Only the Senior Managers of ' + deptName(ev.dept) + ' evaluate its employees. You can still read the evaluations below.'
          : 'There is no open evaluation form for ' + (ev.dept ? deptName(ev.dept) : state.isAdmin ? 'any department' : deptName(myDept())) + ' right now. Ask Total Rewards to create one in the Evaluation forms tab.';
      box.innerHTML = '<div class="tm-empty"><span class="eic">' + I('users') + '</span><div><b>Nothing to evaluate yet</b><p>' + esc(why) + '</p></div></div>';
      return;
    }
    box.innerHTML = '<div class="tm-cards">' + forms.map(function (c) {
      var team = teamOf(c), mine = myRowsFor(c);
      var done = team.filter(function (x) { return mine.some(function (r) { return subjectId(r) === x.id && r.status === 'final'; }); }).length;
      var started = team.filter(function (x) { return mine.some(function (r) { return subjectId(r) === x.id; }); }).length;
      var pct = team.length ? Math.round((done / team.length) * 100) : 0;
      var meta = [teamMeta(c), c.period, c.closes_on ? 'Closes ' + fmtDate(c.closes_on) : ''].filter(Boolean).join(' \u00b7 ');
      var label = !team.length ? '' : done === team.length ? 'Review' : started ? 'Continue' : 'Start';
      return '<div class="tm-card"><div class="tm-top"><span class="lico">' + I('clipboard') + '</span><div class="tm-t"><b>' + esc(c.title) + '</b><span>' + esc(meta) + '</span></div></div>' +
        (team.length
          ? '<div class="tm-prog"><div class="tm-bar" role="progressbar" aria-valuemin="0" aria-valuemax="' + team.length + '" aria-valuenow="' + done + '"><i style="width:' + pct + '%"></i></div><span>' + done + ' of ' + team.length + ' evaluated</span></div>' +
            '<button class="btn btn-primary btn-sm" type="button" data-a="team-open" data-id="' + esc(c.id) + '">' + label + '</button>'
          : '<p class="tm-none">' + (c.category === 'manager' ? 'No employees are in ' + esc(deptName(c.department)) + ' yet. Staffing and Recruitment sets each employee\u2019s department in the Employee Directory.' : 'There is nobody to evaluate here yet.') + '</p>') +
        '</div>';
    }).join('') + '</div>';
  }

  /* the label over the list: which department's evaluated employees these are */
  function drawHeading() {
    var h = $('#ev-sub', ev.box);
    if (!h) return;
    h.hidden = ev.tab === 'forms';
    h.innerHTML = ev.tab === 'forms' ? '' : esc((ev.mode === 'results' ? (CATS[ev.cat] || CATS.manager).name + ' evaluations' : 'Evaluated employees') + ' under ') + '<span class="ev-sub-d">' + esc(ev.dept ? deptName(ev.dept) : 'all departments') + '</span>';
  }

  function visibleRows() {
    var q = ev.q.trim().toLowerCase();
    return ev.rows.filter(function (r) {
      // the Performance Management System page lists the evaluations you write; the Records tab lists one category at a time
      if (ev.mode === 'pms' ? ['manager', 'sm_self', 'director'].indexOf(r.category) === -1 : (ev.cat !== 'all' && r.category !== ev.cat)) return false;
      var p = person(subjectId(r));
      if (ev.dept && (!p || p.department !== ev.dept)) return false;
      return !q || (p && (p.full_name.toLowerCase().indexOf(q) !== -1 || String(p.employee_no || '').toLowerCase().indexOf(q) !== -1)) ||
        r.scorecard_title.toLowerCase().indexOf(q) !== -1 || r.period.toLowerCase().indexOf(q) !== -1 || (r.evaluator_name || '').toLowerCase().indexOf(q) !== -1;
    });
  }
  function editable(r) {
    if (r.status !== 'draft') return false;
    if (r.category === 'manager') return r.evaluator_id === myId() || canBuild();
    if (r.category === 'sm_self') return r.evaluator_id === myId();
    if (r.category === 'director') return !!state.isAdmin;
    return false;
  }
  function deletable(r) {
    if (r.category === 'manager') return r.evaluator_id === myId() || canBuild();
    // the same access as the other evaluations: whoever wrote it (a Senior Manager's own self-assessment, like a manager evaluation), and
    // Total Rewards and the Administrator, who can remove any evaluation (finalised or not)
    if (r.category === 'sm_self') return r.evaluator_id === myId() || canBuild();
    return canBuild();   // self, peer, the employees' evaluations of Senior Managers, and the HR Director's evaluations
  }

  function drawRows() {
    var rows = $('#ev-rows', ev.box), empty = $('#ev-empty', ev.box);
    if (ev.failed) {
      rows.innerHTML = '';
      empty.innerHTML = emptyHtml('clipboard', 'Not set up yet', 'Run supabase/phase5.sql and supabase/phase6.sql in the Supabase SQL editor, then reload this page.');
      empty.hidden = false;
      return;
    }
    if (ev.tab === 'forms') {
      var shown = ev.cards.filter(function (c) { return !ev.dept || c.department === ev.dept; });
      rows.innerHTML = shown.map(function (c) {
        var n = Array.isArray(c.criteria) ? c.criteria.length : 0;
        var dates = c.opens_on || c.closes_on ? [c.opens_on ? 'Opens ' + fmtDate(c.opens_on) : '', c.closes_on ? 'Closes ' + fmtDate(c.closes_on) : ''].filter(Boolean).join(', ') : '';
        var meta = [(CATS[c.category] || CATS.manager).long, c.department ? deptName(c.department) : 'All departments', n + (n === 1 ? ' question' : ' questions'), c.period, dates].filter(Boolean).join(' · ');
        var chip = !c.active ? ['s-archived', 'Hidden'] : isOpen(c) ? ['s-published', 'Open'] : ['s-draft', 'Not open now'];
        return '<li class="lrow" data-id="' + esc(c.id) + '"><button class="lmain" type="button" data-a="edit-form"><span class="lico">' + I('clipboard') + '</span><span class="ltext"><span class="lname">' +
          esc(c.title) + '</span><span class="lmeta">' + esc(meta) + '</span></span></button>' +
          '<div class="lside"><span class="chip ' + chip[0] + '">' + chip[1] + '</span><div class="lacts">' +
          IB('pencil', 'Edit this form', { 'data-a': 'edit-form' }) +
          (c.active ? IB('eyeOff', 'Hide: stop using it', { 'data-a': 'toggle-form' }) : IB('eye', 'Use it again', { 'data-a': 'toggle-form' }, 'good')) +
          IB('trash', 'Delete this form', { 'data-a': 'del-form' }, 'danger') + '</div></div></li>';
      }).join('');
      if (!shown.length) {
        empty.innerHTML = emptyHtml('clipboard', ev.cards.length ? 'No forms for this department' : 'No forms yet', ev.cards.length ? 'Choose another department, or press Create new form.' : 'Press Create new form to build a Self, Peer or Manager evaluation form.');
        empty.hidden = false;
      } else empty.hidden = true;
      return;
    }
    var list = visibleRows();
    rows.innerHTML = list.map(function (r) {
      var p = person(subjectId(r)), cat = CATS[r.category] || CATS.manager;
      var by = r.category === 'self' || r.category === 'sm_self' ? '' : r.evaluator_name ? 'by ' + r.evaluator_name : '';
      var meta = [r.scorecard_title, p && p.department ? deptName(p.department) : '', r.period, by].filter(Boolean).join(' · ');
      return '<li class="lrow" data-id="' + esc(r.id) + '"><button class="lmain" type="button" data-a="open-eval"><span class="lico">' + I('clipboard') + '</span><span class="ltext"><span class="lname">' +
        esc(p ? p.full_name : SM_CATS.indexOf(r.category) !== -1 ? 'Unknown Senior Manager' : 'Unknown employee') + (p && p.employee_no ? ' (' + esc(p.employee_no) + ')' : '') + '</span><span class="lmeta">' + esc(meta) + '</span></span></button>' +
        '<div class="lside"><span class="chip plain">' + esc(cat.name) + '</span><span class="chip ' + (r.status === 'final' ? 's-published' : 's-draft') + '">' + (r.status === 'final' ? 'Final' : 'Draft') + '</span><div class="lacts">' +
        (deletable(r) ? IB('trash', 'Delete this evaluation', { 'data-a': 'del-eval' }, 'danger') : '') + '</div></div></li>';
    }).join('');
    if (!ev.rows.length) {
      empty.innerHTML = emptyHtml('clipboard', 'No evaluations yet', ev.mode === 'pms' ? 'Press Start on a form above to begin.' : 'None have been submitted yet.');
      empty.hidden = false;
    } else if (!list.length) {
      empty.innerHTML = emptyHtml('search', 'Nothing matches', 'Try another search or category.');
      empty.hidden = false;
    } else empty.hidden = true;
  }

  /* ---------- building a form: a page, in the style of Google Forms ---------- */
  function blankQuestion(type) {
    type = type || 'rating';
    return { id: newId(), type: type, title: '', description: '', required: F.isScored(type), options: F.hasOptions(type) ? ['Option 1'] : [], scale: 5, labels: [] };
  }

  function openBuilder(c) {
    bd = {
      id: c ? c.id : null,
      category: c ? c.category : '',
      title: c ? c.title : '',
      description: c ? c.description || '' : '',
      period: c ? c.period || '' : '',
      department: c ? c.department || '' : '',
      opens_on: c ? c.opens_on || '' : '',
      closes_on: c ? c.closes_on || '' : '',
      scale_max: c ? c.scale_max : 5,
      labels: c ? (c.labels || []).slice() : [],
      active: c ? c.active : true,
      sel: 0,
      questions: c ? c.criteria.map(function (x) {
        var t = F.qType(x);
        // a linear scale keeps its own length and names; older ones take the form's, so they become the question's own
        var sc = Number(x.scale) >= 3 && Number(x.scale) <= 10 ? Number(x.scale) : (c.scale_max || 5);
        var nm = Array.isArray(x.labels) ? x.labels.slice() : (c.labels || []).slice(0, sc);
        return { id: x.id || newId(), type: t, title: x.title || '', description: x.description || '', required: F.isRequired(x), options: F.hasOptions(t) && Array.isArray(x.options) ? x.options.slice() : [] , scale: sc, labels: nm };
      }) : [blankQuestion('rating')]
    };
    ev.view = 'builder';
    drawBuilder();
    window.scrollTo(0, 0);
  }

  function readBuilder() {
    var t = $('#bd-title', ev.box);
    if (!t) return;
    bd.title = t.value;
    bd.description = $('#bd-desc', ev.box).value;
    bd.period = $('#bd-period', ev.box).value;
    var dsel = $('#bd-dept', ev.box);
    if (dsel) bd.department = dsel.value;
    bd.opens_on = $('#bd-opens', ev.box).value;
    bd.closes_on = $('#bd-closes', ev.box).value;
    var q = bd.questions[bd.sel], card = $('.gf-card.on[data-i]', ev.box);
    if (q && card) {
      q.title = $('.gf-q-in', card).value;
      q.description = $('.q-desc', card).value;
      q.required = $('.q-req', card).checked;
      if (F.hasOptions(q.type)) q.options = Array.prototype.map.call(card.querySelectorAll('.q-opt'), function (inp) { return inp.value; });
      var sc = $('.q-scale', card);
      if (sc) {
        q.scale = Number(sc.value);
        q.labels = Array.prototype.map.call(card.querySelectorAll('.q-lab'), function (inp) { return inp.value; });
      }
    }
  }

  function formCtx() { return { scale_max: bd.scale_max, labels: bd.labels }; }
  function previewQ(q) {
    var inner = '<div class="gf-qt">' + esc(q.title || 'Untitled question') + (q.required ? '<span class="s">*</span>' : '') + '</div>' + (q.description ? '<div class="gf-qd">' + esc(q.description) + '</div>' : '');
    return inner + F.preview(q, formCtx());
  }

  function optionRows(q) {
    var sq = q.type === 'checkbox';
    return '<div class="gf-opts">' + q.options.map(function (o, k) {
      return '<div class="gf-optrow">' + (q.type === 'dropdown' ? '<span style="width:18px;color:var(--muted)">' + (k + 1) + '.</span>' : '<span class="mark' + (sq ? ' sq' : '') + '"></span>') +
        '<input class="gf-in q-opt" type="text" maxlength="100" value="' + esc(o) + '" placeholder="Option ' + (k + 1) + '" aria-label="Option ' + (k + 1) + '">' +
        (q.options.length > 1 ? IB('x', 'Remove this option', { 'data-q': 'rmopt', 'data-oi': k }) : '') + '</div>';
    }).join('') + '<button class="gf-addopt" type="button" data-q="addopt">Add option</button></div>';
  }

  /* a linear scale: how long it is, and optional names for its points */
  function scaleRows(q) {
    var sc = F.scaleOf(q, formCtx()), opts = [3, 4, 5, 6, 7, 8, 9, 10].map(function (n) { return '<option value="' + n + '"' + (sc === n ? ' selected' : '') + '>1 to ' + n + '</option>'; }).join('');
    var names = '';
    for (var n = 1; n <= sc; n++) {
      names += '<div class="gf-optrow"><span style="width:22px;font-weight:700;color:var(--brown);text-align:center">' + n + '</span><input class="gf-in q-lab" type="text" maxlength="40" value="' + esc(F.nameOf(q, formCtx(), n)) + '" placeholder="Name for ' + n + ' (optional)" aria-label="Name for rating ' + n + '"></div>';
    }
    return '<div class="gf-row" style="margin-top:12px;align-items:center"><label class="gf-lab" style="margin:0;flex:0 0 auto" for="qs-' + esc(q.id) + '">Scale</label><select class="gf-in q-scale" id="qs-' + esc(q.id) + '" style="flex:0 0 120px">' + opts + '</select></div>' +
      '<details style="margin-top:10px"' + (q.labels && q.labels.some(function (l) { return l; }) ? ' open' : '') + '><summary style="cursor:pointer;color:var(--brown);font-weight:600">Name the ratings (optional)</summary><div class="gf-opts">' + names + '</div></details>';
  }

  function editQ(q, i) {
    var scored = F.isScored(q.type);
    var typeOpts = F.TYPES.map(function (t) { return '<option value="' + t[0] + '"' + (q.type === t[0] ? ' selected' : '') + '>' + t[1] + '</option>'; }).join('');
    return '<div class="gf-qtop"><input class="gf-in gf-q-in" type="text" maxlength="160" placeholder="Question" value="' + esc(q.title) + '" aria-label="Question ' + (i + 1) + '">' +
      '<select data-q="type" aria-label="Question type">' + typeOpts + '</select></div>' +
      '<input class="gf-in q-desc" type="text" maxlength="400" placeholder="Description (optional)" value="' + esc(q.description) + '" aria-label="Description for question ' + (i + 1) + '" style="margin-top:8px">' +
      (F.hasOptions(q.type) ? optionRows(q) : F.preview(q, formCtx())) + (q.type === 'rating' ? scaleRows(q) : '') +
      '<div class="gf-qfoot">' + IB('arrowUp', 'Move up', { 'data-q': 'up' }) + IB('arrowDown', 'Move down', { 'data-q': 'down' }) + IB('copy', 'Duplicate', { 'data-q': 'dup' }) + IB('trash', 'Delete question', { 'data-q': 'del' }, 'danger') +
      '<label class="gf-sw"><input class="q-req" type="checkbox"' + (q.required ? ' checked' : '') + '><i></i>Required</label></div>';
  }

  /* the department a form is for: required for a Manager form, optional for Self and Peer */
  function deptOptions() {
    var ks = Object.keys(depts());
    var first = bd.category === 'manager' ? '<option value="">Choose a department</option>' : '<option value="">All departments</option>';
    return first + ks.map(function (k) { return '<option value="' + k + '"' + (bd.department === k ? ' selected' : '') + '>' + esc(depts()[k]) + '</option>'; }).join('');
  }
  function deptHelp() {
    if (bd.category === 'manager') return 'Only the Senior Managers of this department can use the form. They answer it for each employee of the department, one after another.';
    if (bd.category === 'peer') return 'Employees always evaluate teammates of their own department. Choose a department to show the form to that department only, or leave it on All departments.';
    if (bd.category === 'self') return 'Choose a department to show the form to that department only, or leave it on All departments.';
    if (bd.category === 'upward') return 'Employees evaluate the Senior Manager of their OWN department. Leave it on All departments to show the form to everyone (each employee evaluates their own department\u2019s Senior Manager), or choose one department.';
    if (bd.category === 'sm_self') return 'Every Senior Manager fills in their own. Choose a department to show the form to that department\u2019s Senior Managers only, or leave it on All departments.';
    if (bd.category === 'director') return 'The HR Director fills it in for each Senior Manager. A department does not apply.';
    return 'Choose who fills in this form first.';
  }

  function drawBuilder() {
    var cats = GROUPS.map(function (g) {
      return '<div class="gf-qd" style="margin:10px 0 6px;font-weight:700;color:var(--brown)">' + esc(g[1]) + '</div>' +
        Object.keys(CATS).filter(function (k) { return CATS[k].group === g[0]; }).map(function (k) {
          return '<button class="gf-cat" type="button" data-cat-pick="' + k + '" aria-pressed="' + (bd.category === k) + '"' + (bd.id ? ' disabled' : '') + '><b>' + CATS[k].long + '</b><small>' + esc(CATS[k].who) + '</small></button>';
        }).join('');
    }).join('');
    var qs = bd.questions.map(function (q, i) {
      var on = i === bd.sel;
      return '<div class="gf-card' + (on ? ' on' : '') + '" data-i="' + i + '">' + (on ? editQ(q, i) : previewQ(q)) + '</div>';
    }).join('');
    ev.box.innerHTML =
      '<div class="ph">' + IB('back', 'Back to the forms', { 'data-a': 'builder-back' }, 'line') +
      '<div class="ph-main"><h2>' + (bd.id ? 'Edit form' : 'Create new form') + '</h2><p class="sub">Questions are copied into each evaluation when it starts</p></div>' +
      '</div>' +
      '<div class="gf-wrap"><div class="gf">' +
      '<div class="gf-card head"><input class="gf-in gf-title" id="bd-title" type="text" maxlength="160" placeholder="Untitled form" value="' + esc(bd.title) + '" aria-label="Form title">' +
      '<textarea class="gf-in" id="bd-desc" rows="2" maxlength="1000" placeholder="Form description" aria-label="Form description" style="margin-top:6px">' + esc(bd.description) + '</textarea></div>' +
      '<div class="gf-card"><div class="gf-qt">Who fills in this form?' + (bd.id ? '' : '<span class="s">*</span>') + '</div><div class="gf-cats">' + cats + '</div>' + (bd.id ? '<div class="gf-qd" style="margin-top:8px">The category cannot be changed after the form is created.</div>' : '') +
      '<div style="margin-top:14px"><label class="gf-lab" for="bd-dept">Department' + (bd.category === 'manager' ? '<span class="s">*</span>' : '') + '</label><select class="gf-in" id="bd-dept">' + deptOptions() + '</select>' +
      '<div class="gf-qd" style="margin-top:6px">' + esc(deptHelp()) + '</div></div>' +
      '<div class="gf-row" style="margin-top:14px"><div><label class="gf-lab" for="bd-period">Period (for example 2026 Q4)</label><input class="gf-in" id="bd-period" type="text" maxlength="60" value="' + esc(bd.period) + '"></div>' +
      '<div><label class="gf-lab" for="bd-opens">Opens on (optional)</label><input class="gf-in" id="bd-opens" type="date" value="' + esc(bd.opens_on) + '"></div>' +
      '<div><label class="gf-lab" for="bd-closes">Closes on (optional)</label><input class="gf-in" id="bd-closes" type="date" value="' + esc(bd.closes_on) + '"></div>' +
      '</div>' +
      '</div>' +
      qs + '<p class="gf-err" id="bd-err" role="alert" hidden></p>' +
      '<div class="gf-bar" style="margin-top:6px"><span></span><div class="r"><button class="btn btn-ghost btn-sm" type="button" data-a="builder-back">Cancel</button><button class="btn btn-primary btn-sm" type="button" data-a="builder-save" id="bd-save">Save</button></div></div></div>' +
      '<div class="gf-tool">' + IB('plus', 'Add a question', { 'data-a': 'add-q' }) + '</div></div>';
  }

  function builderClick(e) {
    var b = e.target.closest('[data-a],[data-q],[data-cat-pick]');
    var card = e.target.closest('.gf-card[data-i]');
    if (b && b.hasAttribute('data-cat-pick')) {
      if (!bd.id) {
        readBuilder();
        // a new form starts with the title and description of its kind; whatever was typed over them is kept
        var was = CATS[bd.category], now = CATS[b.dataset.catPick];
        if (!bd.title.trim() || (was && bd.title === was.title)) bd.title = now.title;
        if (!bd.description.trim() || (was && bd.description === was.desc)) bd.description = now.desc;
        bd.category = b.dataset.catPick;
        drawBuilder();
      }
      return;
    }
    if (b && b.dataset.a === 'builder-back') { leaveBuilder(); return; }
    if (b && b.dataset.a === 'builder-save') { saveForm(); return; }
    if (b && b.dataset.a === 'add-q') {
      readBuilder();
      bd.questions.push(blankQuestion('rating'));
      bd.sel = bd.questions.length - 1;
      drawBuilder();
      var last = $('.gf-card.on', ev.box);
      if (last) { last.scrollIntoView({ block: 'center' }); $('.gf-q-in', last).focus(); }
      return;
    }
    if (b && b.dataset.q && card && b.tagName !== 'SELECT') {
      readBuilder();
      var i = Number(card.dataset.i), k = b.dataset.q;
      if (k === 'del') { if (bd.questions.length > 1) { bd.questions.splice(i, 1); bd.sel = Math.min(i, bd.questions.length - 1); } }
      else if (k === 'up' && i > 0) { bd.questions.splice(i - 1, 0, bd.questions.splice(i, 1)[0]); bd.sel = i - 1; }
      else if (k === 'down' && i < bd.questions.length - 1) { bd.questions.splice(i + 1, 0, bd.questions.splice(i, 1)[0]); bd.sel = i + 1; }
      else if (k === 'dup') { var cp = JSON.parse(JSON.stringify(bd.questions[i])); cp.id = newId(); bd.questions.splice(i + 1, 0, cp); bd.sel = i + 1; }
      else if (k === 'addopt') { var oq = bd.questions[i]; if (oq.options.length < 30) oq.options.push('Option ' + (oq.options.length + 1)); }
      else if (k === 'rmopt') { var rq = bd.questions[i]; if (rq.options.length > 1) rq.options.splice(Number(b.dataset.oi), 1); }
      drawBuilder();
      return;
    }
    if (card && !card.classList.contains('on') && !e.target.closest('input,textarea,select,button')) {
      readBuilder();
      bd.sel = Number(card.dataset.i);
      drawBuilder();
    }
  }

  function onChange(e) {
    if (ev.view !== 'builder') return;
    if (e.target.matches('select[data-q="type"]')) {
      readBuilder();
      var q = bd.questions[bd.sel];
      q.type = e.target.value;
      q.required = F.isScored(q.type);
      if (F.hasOptions(q.type) && !q.options.length) q.options = ['Option 1'];
      if (q.type === 'rating' && !(Number(q.scale) >= 3)) { q.scale = 5; q.labels = []; }
      drawBuilder();
    } else if (e.target.matches('.q-scale')) {
      readBuilder();
      drawBuilder();
    }
  }

  async function leaveBuilder() {
    ev.view = 'list';
    ev.tab = 'forms';
    shellList();
    await reloadAndDraw();
  }

  async function saveForm() {
    readBuilder();
    var err = $('#bd-err', ev.box), problem = '';
    var qs = bd.questions.map(function (q) {
      var o = { id: q.id, type: q.type, title: String(q.title).trim(), description: String(q.description).trim(), weight: F.isScored(q.type) ? 1 : 0, required: !!q.required };
      if (F.hasOptions(q.type)) o.options = q.options.map(function (x) { return String(x).trim(); }).filter(Boolean);
      if (q.type === 'rating') {
        o.scale = Number(q.scale) >= 3 && Number(q.scale) <= 10 ? Number(q.scale) : 5;
        var nm = (q.labels || []).slice(0, o.scale).map(function (x) { return String(x || '').trim(); });
        o.labels = nm.some(Boolean) ? nm : [];
      }
      return o;
    });
    if (!bd.title.trim()) problem = 'Give the form a title.';
    else if (!bd.category) problem = 'Choose who fills in this form.';
    else if (bd.category === 'manager' && !bd.department) problem = 'Choose the department this form is for.';
    else if (!bd.period.trim()) problem = 'Enter the period for this form, for example 2026 Q4.';
    else if (bd.opens_on && bd.closes_on && bd.closes_on < bd.opens_on) problem = 'The closing date is before the opening date.';
    else if (qs.some(function (q) { return !q.title; })) problem = 'Every question needs a title. Delete any empty ones.';
    else if (qs.some(function (q) { return F.hasOptions(q.type) && !q.options.length; })) problem = 'Add at least one option to every choice question.';
    if (problem) { err.textContent = problem; err.hidden = false; err.scrollIntoView({ block: 'center' }); return; }
    err.hidden = true;
    var fields = {
      title: bd.title.trim(), description: bd.description.trim(), scale_max: bd.scale_max,
      labels: bd.labels.slice(0, bd.scale_max).map(function (l) { return l || ''; }), criteria: qs,
      period: bd.period.trim(), department: bd.category === 'director' ? null : bd.department || null, opens_on: bd.opens_on || null, closes_on: bd.closes_on || null
    };
    var save = $('#bd-save', ev.box);
    save.disabled = true;
    var res = bd.id
      ? await sb.from('scorecards').update(fields).eq('id', bd.id).select('id').maybeSingle()
      : await sb.from('scorecards').insert(Object.assign({ active: true, category: bd.category }, fields)).select('id').maybeSingle();
    save.disabled = false;
    if (res.error || !res.data) { err.textContent = "Couldn't save that. " + (res.error && res.error.message ? res.error.message : 'You may not have permission.'); err.hidden = false; return; }
    logAction(bd.id ? 'evalform.edit' : 'evalform.add', fields.title, { id: res.data.id, category: bd.category, department: fields.department });
    toast(bd.id ? 'Saved. Evaluations already written keep their own copy.' : 'Form created.', 'ok');
    await leaveBuilder();
  }

  async function toggleForm(c) {
    busy('Saving…');
    var res = await sb.from('scorecards').update({ active: !c.active }).eq('id', c.id).select('id').maybeSingle();
    busy('');
    if (res.error || !res.data) { toast("Couldn't save that. You may not have permission.", 'bad'); return; }
    logAction(c.active ? 'evalform.hide' : 'evalform.show', c.title, { id: c.id });
    await reloadAndDraw();
  }
  async function removeForm(c) {
    var ok = await ask({ title: 'Delete This Form?', text: '"' + c.title + '" will be deleted. Evaluations already written with it are kept in full.', ok: 'Delete', danger: true });
    if (!ok) return;
    busy('Deleting…');
    var res = await sb.from('scorecards').delete().eq('id', c.id).select('id');
    busy('');
    if (res.error || !(res.data || []).length) { toast("Couldn't delete that form. " + (res.error && res.error.message ? res.error.message : 'You may not have permission.'), 'bad'); return; }
    logAction('evalform.delete', c.title, { id: c.id });
    toast('Deleted.', 'ok');
    await reloadAndDraw();
  }

  /* ---------- the team evaluation: the form, answered for each employee of the department, one page each ---------- */
  function blankCriteria(card) {
    return card.criteria.map(function (c) {
      var t = F.qType(c);
      var sc = Number(c.scale) >= 3 && Number(c.scale) <= 10 ? Number(c.scale) : card.scale_max;
      var q = { id: c.id, type: t, title: c.title, description: c.description || '', weight: F.isScored(t) ? 1 : 0, required: F.isRequired(c), options: F.hasOptions(t) && Array.isArray(c.options) ? c.options : [], rating: null, comment: '', picked: [] };
      if (t === 'rating') { q.scale = sc; q.labels = Array.isArray(c.labels) ? c.labels : (card.labels || []).slice(0, sc); }
      return q;
    });
  }
  function teamCtx() { return { scale_max: tm.card.scale_max, labels: Array.isArray(tm.card.labels) ? tm.card.labels : [] }; }
  function teamState(pid) {
    var r = tm.rows[pid];
    return !r ? ['plain', 'Not started'] : r.status === 'final' ? ['s-published', 'Final'] : ['s-draft', 'Draft'];
  }

  function openTeam(card) {
    var people = teamOf(card);
    if (!people.length) { toast(card.category === 'manager' ? 'Nobody is in ' + deptName(card.department) + ' yet.' : card.category === 'sm_self' ? "Your account isn't listed as a Senior Manager." : 'There are no Senior Managers to evaluate yet.', 'bad'); return; }
    var rows = {};
    myRowsFor(card).forEach(function (r) { rows[subjectId(r)] = r; });
    // pick up where you left off: the first employee who is not finalised yet
    var at = 0;
    for (var k = 0; k < people.length; k++) { if (!rows[people[k].id] || rows[people[k].id].status !== 'final') { at = k; break; } at = k; }
    var allDone = people.every(function (x) { return rows[x.id] && rows[x.id].status === 'final'; });
    tm = { card: card, people: people, rows: rows, i: allDone ? 0 : at, summary: allDone, qs: [], over: '', final: false, dirty: false };
    ev.view = 'team';
    loadCurrent();
    drawTeam();
    window.scrollTo(0, 0);
  }

  function loadCurrent() {
    var p = tm.people[tm.i], r = p && tm.rows[p.id];
    tm.qs = r ? JSON.parse(JSON.stringify(r.criteria || [])) : blankCriteria(tm.card);
    tm.over = r ? r.overall_comment || '' : '';
    tm.final = !!(r && r.status === 'final');
    tm.dirty = false;
  }
  function readTeamOver() {
    var o = $('#tm-over', ev.box);
    if (o && !tm.final) tm.over = o.value.trim();
  }

  function teamHead(sub) {
    return '<div class="ph">' + IB('back', 'Back to the evaluations', { 'data-a': 'team-back' }, 'line') +
      '<div class="ph-main"><h2>' + esc(tm.card.title) + '</h2><p class="sub">' + esc(sub) + '</p></div>' +
      '<div class="ph-actions">' + (tm.summary ? '' : '<button class="btn btn-ghost btn-sm" type="button" data-a="team-summary">Team summary</button>') + '</div></div>';
  }
  function stepper() {
    return '<div class="tm-steps" role="group" aria-label="Employees">' + tm.people.map(function (x, k) {
      var st = teamState(x.id)[0];
      return '<button class="tm-step ' + st + (!tm.summary && k === tm.i ? ' on' : '') + '" type="button" data-ti="' + k + '" aria-label="' + esc(x.full_name) + ': ' + esc(teamState(x.id)[1]) + '"' + (!tm.summary && k === tm.i ? ' aria-current="step"' : '') + '><span>' + (k + 1) + '</span></button>';
    }).join('') + '</div>';
  }

  function drawTeam() {
    if (tm.summary) { drawTeamSummary(); return; }
    var p = tm.people[tm.i], last = tm.i === tm.people.length - 1, ro = tm.final;
    var done = tm.people.filter(function (x) { return tm.rows[x.id] && tm.rows[x.id].status === 'final'; }).length;
    var st = teamState(p.id);
    ev.box.innerHTML = teamHead(teamMeta(tm.card) + ' \u00b7 ' + tm.card.period) +
      '<div class="gf">' +
      '<div class="gf-card head tm-who"><div class="tm-count">' + (tm.card.category === 'sm_self' ? 'Your self-assessment' : (tm.card.category === 'director' ? 'Senior Manager ' : 'Employee ') + (tm.i + 1) + ' of ' + tm.people.length) + '<span>' + done + ' finalised</span></div>' + (tm.people.length > 1 ? stepper() : '') +
      '<div class="tm-emp"><span class="tm-av' + (photoOf(p) ? ' has-pic' : '') + '" aria-hidden="true">' + picHtml(p) + '</span><div><h1 class="gf-h1">' + esc(p.full_name) + '</h1><div class="gf-meta">' +
      esc([p.employee_no, p.position, p.sm && p.department ? deptName(p.department) : ''].filter(Boolean).join(' \u00b7 ')) + '</div></div><span class="chip ' + st[0] + '">' + st[1] + '</span></div>' +
      (tm.card.description ? '<div class="gf-desc">' + esc(tm.card.description) + '</div>' : '') +
      (ro ? '' : '<div class="gf-req">* Required</div>') + '</div>' +
      tm.qs.map(function (c, k) { return F.card(c, teamCtx(), ro, k); }).join('') +
      // no "Overall comments" box is added to a form any more (a form can have its own written question); an evaluation that already has
      // overall comments still shows them
      (tm.over ? '<div class="gf-card"><div class="gf-qt">Overall comments</div><div class="gf-ans"><textarea id="tm-over" maxlength="3000" rows="3"' + (ro ? ' disabled' : '') + '>' + esc(tm.over) + '</textarea></div></div>' : '') +
      '<p class="gf-err" id="tm-err" role="alert" hidden></p>' +
      '<div class="gf-bar"><div class="l"><button class="btn btn-ghost btn-sm" type="button" data-a="team-prev"' + (tm.i === 0 ? ' disabled' : '') + '>Back</button>' +
      '<button class="btn btn-ghost btn-sm" type="button" data-a="team-skip">' + (last ? 'Finish later' : 'Next') + '</button></div><div class="r">' +
      (ro ? '<button class="btn btn-ghost btn-sm" type="button" data-a="team-reopen">Reopen</button>'
        : '<button class="btn btn-ghost btn-sm" type="button" data-a="team-save">Save draft</button><button class="btn btn-primary btn-sm" type="button" data-a="team-final" id="tm-final">' + (last ? 'Finalise and finish' : 'Finalise and next') + '</button>') +
      '</div></div></div>';
  }

  function drawTeamSummary() {
    var n = tm.people.length, fin = 0, dr = 0;
    tm.people.forEach(function (x) { var r = tm.rows[x.id]; if (r && r.status === 'final') fin++; else if (r) dr++; });
    var left = n - fin - dr;
    ev.box.innerHTML = teamHead(teamMeta(tm.card) + ' \u00b7 ' + tm.card.period) +
      '<div class="gf"><div class="gf-card head"><h1 class="gf-h1">' + (fin === n ? (tm.card.category === 'sm_self' ? 'Your self-assessment is done' : 'Everyone is evaluated') : tm.card.category === 'sm_self' ? 'Your self-assessment' : 'Team summary') + '</h1>' +
      '<div class="gf-meta">' + fin + ' finalised' + (dr ? ' \u00b7 ' + dr + ' draft' + (dr === 1 ? '' : 's') : '') + (left ? ' \u00b7 ' + left + ' not started' : '') + '</div>' +
      '<div class="tm-prog" style="margin-top:12px"><div class="tm-bar"><i style="width:' + Math.round((fin / n) * 100) + '%"></i></div><span>' + fin + ' of ' + n + '</span></div></div>' +
      '<div class="gf-card"><ul class="rows tm-sum">' + tm.people.map(function (x, k) {
        var st = teamState(x.id);
        return '<li class="lrow"><button class="lmain" type="button" data-ti="' + k + '"><span class="lico' + (photoOf(x) ? ' has-pic' : '') + '">' + picHtml(x) + '</span><span class="ltext"><span class="lname">' + esc(x.full_name) +
          '</span><span class="lmeta">' + esc([x.employee_no, x.position, x.sm && x.department ? deptName(x.department) : ''].filter(Boolean).join(' \u00b7 ')) + '</span></span></button><div class="lside"><span class="chip ' + st[0] + '">' + st[1] + '</span></div></li>';
      }).join('') + '</ul></div>' +
      '<div class="gf-bar"><div class="l"><button class="btn btn-ghost btn-sm" type="button" data-a="team-prev-sum">' + (left || dr ? 'Continue evaluating' : 'Review again') + '</button></div><div class="r"><button class="btn btn-primary btn-sm" type="button" data-a="team-back">Done</button></div></div></div>';
  }

  function showTeamErr(text) {
    var e = $('#tm-err', ev.box);
    if (e) { e.textContent = text; e.hidden = !text; if (text) e.scrollIntoView({ block: 'center' }); }
  }

  /* writes the page to the database: the first save of an employee creates their evaluation */
  async function saveTeam(finalise) {
    readTeamOver();
    var p = tm.people[tm.i], r = tm.rows[p.id], card = tm.card;
    if (finalise) {
      var ids = F.missing(tm.qs);
      if (ids.length) { F.markMissing(ev.box, ids); showTeamErr('Answer every required question before you finalise.'); return false; }
    }
    showTeamErr('');
    var btns = Array.prototype.slice.call(ev.box.querySelectorAll('.gf-bar button'));
    btns.forEach(function (x) { x.disabled = true; });
    var fields = { criteria: tm.qs, overall_comment: tm.over, status: finalise ? 'final' : 'draft' };
    var res = r
      ? await sb.from('evaluations').update(fields).eq('id', r.id).select(COLS).maybeSingle()
      : await sb.from('evaluations').insert(Object.assign(SM_CATS.indexOf(card.category) !== -1 ? { subject_profile_id: p.id } : { employee_id: p.id }, { scorecard_id: card.id, scorecard_title: card.title, period: card.period, scale_max: card.scale_max }, fields)).select(COLS).maybeSingle();
    btns.forEach(function (x) { x.disabled = false; });
    if (res.error || !res.data) {
      showTeamErr("Couldn't save that. " + (res.error && res.error.message ? res.error.message : 'You may not have permission.'));
      return false;
    }
    tm.rows[p.id] = res.data;
    if (r) ev.rows = ev.rows.map(function (x) { return x.id === r.id ? res.data : x; }); else ev.rows.unshift(res.data);
    tm.dirty = false;
    logAction(finalise ? 'evaluation.finalise' : 'evaluation.save', tag(p, {}) + ' / ' + card.period, { id: res.data.id });
    return true;
  }

  /* moves to another page; what you typed is kept as a draft first (a finalised one is left alone) */
  async function goTeam(to) {
    if (!tm.summary) {
      readTeamOver();
      if (!tm.final && (tm.dirty || tm.over)) { if (!(await saveTeam(false))) return false; }
    }
    if (to === 'summary') tm.summary = true;
    else { tm.summary = false; tm.i = Math.max(0, Math.min(tm.people.length - 1, to)); loadCurrent(); }
    drawTeam();
    window.scrollTo(0, 0);
    return true;
  }
  async function finishAndNext() {
    if (!(await saveTeam(true))) return;
    toast('Finalised.', 'ok');
    if (tm.i < tm.people.length - 1) { tm.i += 1; loadCurrent(); drawTeam(); } else { tm.summary = true; drawTeam(); }
    window.scrollTo(0, 0);
  }
  async function reopenTeam() {
    var p = tm.people[tm.i], r = tm.rows[p.id];
    var ok = await ask({ title: 'Reopen This Evaluation?', text: 'It goes back to a draft so you can change it. This is written to the activity log.', ok: 'Reopen' });
    if (!ok) return;
    var res = await sb.from('evaluations').update({ status: 'draft' }).eq('id', r.id).select(COLS).maybeSingle();
    if (res.error || !res.data) { toast("Couldn't reopen that. You may not have permission.", 'bad'); return; }
    logAction('evaluation.reopen', tag(p, {}) + ' / ' + r.period, { id: r.id });
    tm.rows[p.id] = res.data;
    ev.rows = ev.rows.map(function (x) { return x.id === r.id ? res.data : x; });
    loadCurrent();
    drawTeam();
  }

  function teamClick(e) {
    var step = e.target.closest('[data-ti]');
    if (step) { goTeam(Number(step.dataset.ti)); return; }
    var b = e.target.closest('[data-a]');
    if (!b) return;
    var a = b.dataset.a;
    if (a === 'team-back') {
      (async function () { if (tm.summary || (await goTeam('summary'))) { tm = null; backToEvals(); } })();
    }
    else if (a === 'team-summary') goTeam('summary');
    else if (a === 'team-prev-sum') {
      var first = 0;
      for (var k = 0; k < tm.people.length; k++) { var r = tm.rows[tm.people[k].id]; if (!r || r.status !== 'final') { first = k; break; } }
      goTeam(first);
    }
    else if (a === 'team-prev') goTeam(tm.i - 1);
    else if (a === 'team-skip') goTeam(tm.i < tm.people.length - 1 ? tm.i + 1 : 'summary');
    else if (a === 'team-save') { saveTeam(false).then(function (ok) { if (ok) { toast('Draft saved.', 'ok'); drawTeam(); } }); }
    else if (a === 'team-final') finishAndNext();
    else if (a === 'team-reopen') reopenTeam();
  }

  /* ---------- filling in or reading one evaluation: a page ---------- */
  function openEval(row) {
    ev.cur = row;
    ev.card = ev.cards.filter(function (c) { return c.id === row.scorecard_id; })[0] || null;
    ev.view = 'eval';
    drawEval();
    window.scrollTo(0, 0);
  }

  function evalCtx() { return { scale_max: ev.cur.scale_max, labels: ev.card && Array.isArray(ev.card.labels) ? ev.card.labels : [] }; }

  function drawEval() {
    var r = ev.cur, p = person(subjectId(r)), cat = CATS[r.category] || CATS.manager;
    var ro = !editable(r);
    var by = r.category === 'self' ? 'Self-assessment by the employee' : r.category === 'sm_self' ? 'Self-assessment by the Senior Manager' : r.category === 'upward' ? 'Evaluation of the Senior Manager' : cat.long + (r.evaluator_name ? ' by ' + r.evaluator_name : '');
    var meta = [p ? p.employee_no : '', r.scorecard_title, r.period, by].filter(Boolean);
    ev.box.innerHTML =
      '<div class="ph">' + IB('back', 'Back to the evaluations', { 'data-a': 'eval-back' }, 'line') + '<div class="ph-main"><h2>' + esc(p ? p.full_name : 'Employee') + '</h2><p class="sub">' + esc(cat.long) + '</p></div></div>' +
      '<div class="gf"><div class="gf-card head"><h1 class="gf-h1">' + esc(r.scorecard_title) + '</h1><div class="gf-meta"><b>' + esc(p ? p.full_name : '') + '</b></div><div class="gf-meta">' + meta.map(esc).join(' · ') + '</div>' +
      '<div class="gf-meta"><span class="gf-chip">' + (r.status === 'final' ? 'Final' : 'Draft') + '</span>' + (r.status === 'final' && r.finalized_at ? '<span>Finalised ' + esc(fmtDay(r.finalized_at)) + '</span>' : '') + '</div></div>' +
      (r.criteria || []).map(function (c, i) { return F.card(c, evalCtx(), ro, i); }).join('') +
      (r.overall_comment ? '<div class="gf-card"><div class="gf-qt">Overall comments</div><div class="gf-ans"><textarea id="ee-over" maxlength="3000" rows="3"' + (ro ? ' disabled' : '') + '>' + esc(r.overall_comment) + '</textarea></div></div>' : '') +
      '<p class="gf-err" id="ee-err" role="alert" hidden></p>' +
      '<div class="gf-bar"><div class="l"><button class="btn btn-ghost btn-sm" type="button" data-a="eval-back">Close</button><button class="btn btn-ghost btn-sm" type="button" data-a="print">Print or PDF</button>' + (deletable(r) ? '<button class="btn btn-ghost btn-sm" type="button" data-a="del-this">Delete</button>' : '') + '</div><div class="r">' +
      (ro ? (r.status === 'final' && r.category === 'manager' && (r.evaluator_id === myId() || canBuild()) ? '<button class="btn btn-ghost btn-sm" type="button" data-a="reopen">Reopen</button>' : '')
        : '<button class="btn btn-ghost btn-sm" type="button" data-a="save-draft" id="ee-save">Save draft</button><button class="btn btn-primary btn-sm" type="button" data-a="finalise" id="ee-final">Finalise</button>') + '</div></div></div>';
  }

  function readEval() {
    var over = $('#ee-over', ev.box);
    if (over) ev.cur.overall_comment = over.value.trim();
  }

  async function saveEval(finalise) {
    var r = ev.cur, err = $('#ee-err', ev.box);
    readEval();
    if (finalise) {
      var ids = F.missing(r.criteria);
      if (ids.length) { F.markMissing(ev.box, ids); err.textContent = 'Answer every required question before you finalise.'; err.hidden = false; return; }
    }
    err.hidden = true;
    var btns = [$('#ee-save', ev.box), $('#ee-final', ev.box)];
    btns.forEach(function (b) { if (b) b.disabled = true; });
    var res = await sb.from('evaluations').update({ criteria: r.criteria, overall_comment: r.overall_comment, status: finalise ? 'final' : 'draft' }).eq('id', r.id).select(COLS).maybeSingle();
    btns.forEach(function (b) { if (b) b.disabled = false; });
    if (res.error || !res.data) { err.textContent = "Couldn't save that. " + (res.error && res.error.message ? res.error.message : 'You may not have permission.'); err.hidden = false; return; }
    var p = person(subjectId(r));
    logAction(finalise ? 'evaluation.finalise' : 'evaluation.save', tag(p, r) + ' / ' + r.period, { id: r.id });
    toast(finalise ? 'Evaluation finalised.' : 'Draft saved.', 'ok');
    await backToEvals();
  }

  async function reopen() {
    var r = ev.cur;
    var ok = await ask({ title: 'Reopen This Evaluation?', text: 'It goes back to a draft so you can change it. This is written to the activity log.', ok: 'Reopen' });
    if (!ok) return;
    var res = await sb.from('evaluations').update({ status: 'draft' }).eq('id', r.id).select(COLS).maybeSingle();
    if (res.error || !res.data) { toast("Couldn't reopen that. You may not have permission.", 'bad'); return; }
    var p = person(subjectId(r));
    logAction('evaluation.reopen', tag(p, r) + ' / ' + r.period, { id: r.id });
    toast('Reopened as a draft.', 'ok');
    ev.rows = ev.rows.map(function (x) { return x.id === r.id ? res.data : x; });
    openEval(res.data);
  }

  async function removeEval(r) {
    var p = person(subjectId(r));
    var ok = await ask({ title: 'Delete This Evaluation?', text: 'The ' + (CATS[r.category] || CATS.manager).long.toLowerCase() + (p ? ' of ' + p.full_name : '') + (r.status === 'final' ? ' is finalised. It' : '') + ' will be permanently deleted. This is written to the activity log.', ok: 'Delete', danger: true });
    if (!ok) return;
    busy('Deleting…');
    var res = await sb.from('evaluations').delete().eq('id', r.id).select('id');
    busy('');
    if (res.error || !(res.data || []).length) { toast("Couldn't delete that. " + (res.error && res.error.message ? res.error.message : 'You may not have permission.'), 'bad'); return false; }
    logAction('evaluation.delete', tag(p, r) + ' / ' + r.period, { id: r.id });
    toast('Deleted.', 'ok');
    ev.rows = ev.rows.filter(function (x) { return x.id !== r.id; });
    if (ev.view === 'list') await reloadAndDraw();
    return true;
  }

  async function backToEvals() {
    ev.view = 'list';
    ev.tab = 'evals';
    if (ev.mode === 'results') shellResults(); else shellList();
    await reloadAndDraw();
  }

  /* ---------- copies: a spreadsheet of the evaluations, and a printable page for one ---------- */
  function csvCell(v) {
    var t = String(v === null || v === undefined ? '' : v).replace(/\r\n?/g, '\n');
    if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;                 // keep a spreadsheet from running typed text as a formula
    return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
  }
  function exportCsv() {
    var list = visibleRows();
    if (!list.length) { toast('Nothing to export.', 'bad'); return; }
    var titles = [];
    list.forEach(function (r) { (r.criteria || []).forEach(function (c) { if (titles.indexOf(c.title) === -1) titles.push(c.title); }); });
    var head = ['Category', 'Employee ID', 'Employee', 'Department', 'Form', 'Period', 'Status', 'Rating scale (max)', 'Evaluated by', 'Finalised on', 'Overall comments'];
    titles.forEach(function (t) { head.push(t + ' - rating', t + ' - comment'); });
    var lines = [head.map(csvCell).join(',')];
    list.forEach(function (r) {
      var p = person(subjectId(r));
      var row = [(CATS[r.category] || CATS.manager).name, p ? p.employee_no : '', p ? p.full_name : '', p && p.department ? deptName(p.department) : '', r.scorecard_title, r.period, r.status === 'final' ? 'Final' : 'Draft',
        r.scale_max, r.evaluator_name, fmtDay(r.finalized_at), r.overall_comment];
      titles.forEach(function (t) {
        var c = (r.criteria || []).filter(function (x) { return x.title === t; })[0];
        row.push(c && c.rating ? c.rating : '', c ? (F.isScored(F.qType(c)) ? c.comment || '' : F.text(c)) : '');
      });
      lines.push(row.map(csvCell).join(','));
    });
    var blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'sinaglikha-evaluations-' + today() + '.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    logAction('evaluation.export', list.length + (list.length === 1 ? ' evaluation' : ' evaluations'), { rows: list.length });
    toast('Downloaded ' + list.length + (list.length === 1 ? ' evaluation.' : ' evaluations.'), 'ok');
  }

  function printEval(r) {
    var p = person(subjectId(r)), card = ev.cards.filter(function (c) { return c.id === r.scorecard_id; })[0] || null, cat = CATS[r.category] || CATS.manager;
    var w = window.open('', '_blank');
    if (!w) { toast('Allow pop-ups to print or save a PDF.', 'bad'); return; }
    var rows = (r.criteria || []).map(function (c) {
      var qt = F.qType(c);
      if (!F.isScored(qt)) return '<tr><td><b>' + esc(c.title) + '</b>' + (c.description ? '<div class="m">' + esc(c.description) + '</div>' : '') + '</td><td colspan="2">' + esc(F.text(c)) + '</td></tr>';
      var mx = F.maxOf(c, { scale_max: r.scale_max }), lab = c.rating && qt === 'rating' ? F.nameOf(c, card || { labels: [] }, Number(c.rating)) : '';
      return '<tr><td><b>' + esc(c.title) + '</b>' + (c.description ? '<div class="m">' + esc(c.description) + '</div>' : '') + '</td>' +
        '<td class="c"><b>' + (c.rating ? esc(c.rating) + ' / ' + esc(mx) : 'Not rated') + '</b>' + (lab ? '<div class="m">' + esc(lab) + '</div>' : '') + '</td><td>' + esc(c.comment || '') + '</td></tr>';
    }).join('');
    w.document.write('<!doctype html><html><head><meta charset="utf-8"><title>Evaluation - ' + esc(p ? p.full_name : '') + ' - ' + esc(r.period) + '</title><style>' +
      'body{font:14px/1.5 Arial,Helvetica,sans-serif;color:#2B1D16;margin:28px}h1{font-size:22px;margin:0 0 2px;color:#4A2E22}h2{font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#B3361A;margin:0 0 14px}' +
      '.meta{display:grid;grid-template-columns:repeat(2,1fr);gap:4px 24px;margin:12px 0 16px}.meta span{color:#6B5648;font-size:12px}' +
      'table{width:100%;border-collapse:collapse}th,td{border:1px solid #E6D9C4;padding:7px 9px;vertical-align:top;text-align:left}th{background:#FBF3CB;font-size:12px}.c{text-align:center;white-space:nowrap}.m{color:#6B5648;font-size:12px}' +
      '.over{border:1px solid #E6D9C4;border-radius:8px;padding:10px 12px;margin-top:14px;white-space:pre-wrap}.foot{margin-top:22px;color:#6B5648;font-size:11px}@media print{body{margin:14mm}}</style></head><body>' +
      '<h2>SINAGLIKHA &middot; ' + esc(cat.long) + '</h2><h1>' + esc(p ? p.full_name : 'Employee') + '</h1>' +
      '<div class="meta"><div><span>Employee ID</span><br>' + esc(p ? p.employee_no : '') + '</div><div><span>Period</span><br>' + esc(r.period) + '</div>' +
      '<div><span>Form</span><br>' + esc(r.scorecard_title) + '</div><div><span>' + (r.category === 'self' ? 'Written by' : 'Evaluated by') + '</span><br>' + esc(r.category === 'self' ? 'The employee' : r.evaluator_name || '') + '</div>' +
      '<div><span>Status</span><br>' + (r.status === 'final' ? 'Final' : 'Draft') + '</div><div><span>' + (r.status === 'final' ? 'Finalised on' : 'Last saved') + '</span><br>' + esc(fmtDay(r.status === 'final' ? r.finalized_at : r.updated_at)) + '</div></div>' +
      '<table><thead><tr><th>Question</th><th class="c">Rating</th><th>Comment</th></tr></thead><tbody>' + rows + '</tbody></table>' +
      (r.overall_comment ? '<div class="over"><b>Overall comments</b><br>' + esc(r.overall_comment) + '</div>' : '') +
      '<div class="foot">Confidential. Printed ' + esc(fmtDay(new Date().toISOString())) + '.</div></body></html>');
    w.document.close();
    w.focus();
    setTimeout(function () { w.print(); }, 250);
    logAction('evaluation.print', tag(p, r) + ' / ' + r.period, { id: r.id });
  }

  /* ---------- clicks ---------- */
  function onClick(e) {
    if (ev.view === 'builder') { builderClick(e); return; }
    if (ev.view === 'team') { teamClick(e); return; }
    var t = e.target.closest('[data-tab]');
    if (t && ev.view === 'list') { ev.tab = t.dataset.tab; drawList(); return; }
    var cat = e.target.closest('[data-cat]');
    if (cat && ev.view === 'list') { ev.cat = cat.dataset.cat; drawList(); return; }
    var b = e.target.closest('[data-a]');
    if (!b) return;
    var a = b.dataset.a;
    if (a === 'back') { ev.ctx.back(); return; }
    if (a === 'new-form') { openBuilder(null); return; }
    if (a === 'team-open') {
      var tc = ev.cards.filter(function (x) { return x.id === b.dataset.id; })[0];
      if (tc) openTeam(tc);
      return;
    }
    if (a === 'export') { exportCsv(); return; }
    if (a === 'eval-back') { backToEvals(); return; }
    if (a === 'print') { readEval(); printEval(ev.cur); return; }
    if (a === 'save-draft') { saveEval(false); return; }
    if (a === 'finalise') { saveEval(true); return; }
    if (a === 'reopen') { reopen(); return; }
    if (a === 'del-this') { removeEval(ev.cur).then(function (ok) { if (ok) backToEvals(); }); return; }
    var li = e.target.closest('li.lrow'), id = li && li.dataset.id;
    if (!id) return;
    if (ev.tab === 'forms') {
      var c = ev.cards.filter(function (x) { return x.id === id; })[0];
      if (!c) return;
      if (a === 'edit-form') openBuilder(c);
      else if (a === 'toggle-form') toggleForm(c);
      else if (a === 'del-form') removeForm(c);
    } else {
      var r = ev.rows.filter(function (x) { return x.id === id; })[0];
      if (!r) return;
      if (a === 'open-eval') openEval(r);
      else if (a === 'del-eval') removeEval(r);
    }
  }

  window.MembersEvaluations = {
    open: async function (box, ctx) {
      ev.box = box;
      ev.ctx = ctx;
      ev.mode = 'pms';
      ev.view = 'list';
      ev.tab = 'evals';
      ev.cat = 'manager';
      ev.q = '';
      ev.dept = !state.isAdmin && myDept() ? myDept() : '';
      shellList();
      box.onclick = onClick;
      box.onchange = onChange;
      bindAnswers(box);
      await load();
      drawList();
    },
    /* Records tab, Evaluation Results: the evaluations of one category (manager, self or peer) */
    openResults: async function (box, category) {
      ev.box = box;
      ev.ctx = null;
      ev.mode = 'results';
      ev.view = 'list';
      ev.tab = 'evals';
      ev.cat = category;
      ev.q = '';
      ev.dept = '';
      shellResults();
      box.onclick = onClick;
      box.onchange = onChange;
      bindAnswers(box);
      await load();
      drawList();
    }
  };

  /* the answering controls on an evaluation page: bound once per box, whichever screen hosts it */
  function bindAnswers(box) {
    if (box._efBound) return;
    box._efBound = true;
    F.bind(box, function () { return ev.view === 'eval' && ev.cur ? ev.cur.criteria : ev.view === 'team' && tm ? tm.qs : []; },
      function () { return ev.view === 'eval' && ev.cur ? evalCtx() : ev.view === 'team' && tm ? teamCtx() : { scale_max: 5, labels: [] }; },
      function () { if (ev.view === 'team' && tm) tm.dirty = true; });
    box.addEventListener('input', function (e) { if (ev.view === 'team' && tm && e.target.id === 'tm-over') tm.dirty = true; });
  }
})();
