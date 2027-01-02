// Tick's private stats page. It only reads, and it asks Firebase directly.
//
// The key below is not a password: it only says WHICH Firebase project to ask, and
// it is also inside every copy of the app. What protects the data is firestore.rules:
// Google's servers answer only people listed in config/admins.
const PROJECT = 'tick-attendance';
const KEY = 'AIzaSyAXjAc6RLeKR997E6sNETJOqjEy_7XCI04';
const DB = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const MAX_ROWS = 5000; // per kind of data, to stay far below the free daily limit
const PAGE = 50;

const DEPARTMENTS = {
  "WRIE": "Water Resources and Irrigation Engineering",
  "HWRE": "Hydraulic and Water Resources Engineering",
  "STAT": "Statistics",
  "PLSC": "Plant Science",
  "CS": "Computer Science",
  "IT": "Information Technology",
  "IS": "Information Systems",
  "SE": "Software Engineering",
  "ECE": "Electrical and Computer Engineering",
  "CE": "Civil Engineering",
  "ME": "Mechanical Engineering",
  "CHE": "Chemical Engineering",
  "ARCH": "Architecture",
  "ACFN": "Accounting and Finance",
  "MGMT": "Management",
  "ECON": "Economics",
  "MED": "Medicine",
  "NURS": "Nursing",
  "PHARM": "Pharmacy",
  "PH": "Public Health",
  "LAW": "Law",
  "MATH": "Mathematics",
  "PHYS": "Physics",
  "CHEM": "Chemistry",
  "BIO": "Biology",
  "ENG": "English Language and Literature",
  "OTHER": "Other",
};
const FACULTIES = {
  "AMIT": "Arba Minch Institute of Technology",
  "AWTI": "Arba Minch Water Technology Institute",
  "CNS": "College of Natural Sciences",
  "CBE": "College of Business and Economics",
  "CSSH": "College of Social Sciences and Humanities",
  "CMHS": "College of Medicine and Health Sciences",
  "CAS": "College of Agricultural Sciences",
  "LAW": "School of Law",
  "OTHER": "Other",
};

const $ = (id) => document.getElementById(id);
let idToken = null;
let people = [];
let shown = PAGE;

// ---------- Firebase ----------

class Problem extends Error {}

async function post(url, body, headers = {}) {
  let response;
  try {
    response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  } catch {
    throw new Problem('No connection. Check your internet and try again.');
  }
  const data = await response.json().catch(() => ({}));
  if (response.ok) return data;
  const error = (Array.isArray(data) ? data[0] : data).error ?? {};
  throw Object.assign(new Error(error.message ?? String(response.status)), { status: response.status });
}

async function signIn(email, password) {
  try {
    const user = await post(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${KEY}`, { email, password, returnSecureToken: true });
    idToken = user.idToken;
    sessionStorage.setItem('tick', user.refreshToken); // gone when the tab closes
  } catch (e) {
    if (e instanceof Problem) throw e;
    if (/TOO_MANY/.test(e.message)) throw new Problem('Too many tries. Wait a few minutes, then try again.');
    throw new Problem('Wrong email or password.');
  }
}

async function renewSignIn() {
  try {
    const user = await post(`https://securetoken.googleapis.com/v1/token?key=${KEY}`, { grant_type: 'refresh_token', refresh_token: sessionStorage.getItem('tick') });
    idToken = user.id_token;
    sessionStorage.setItem('tick', user.refresh_token);
  } catch (e) {
    if (e instanceof Problem) throw e;
    signOut();
    throw new Problem('Your sign-in ended. Sign in again.');
  }
}

function plain(value) {
  if ('timestampValue' in value) return new Date(value.timestampValue);
  if ('integerValue' in value) return Number(value.integerValue);
  return Object.values(value)[0];
}

/** Reads only the named fields, so private ones (like QR secrets) never reach this page. */
async function read(collectionId, fields, everywhere = false) {
  const rows = await post(`${DB}:runQuery`, {
    structuredQuery: {
      from: [{ collectionId, allDescendants: everywhere }],
      select: { fields: fields.map((fieldPath) => ({ fieldPath })) },
      limit: MAX_ROWS,
    },
  }, { Authorization: `Bearer ${idToken}` });
  return rows.filter((row) => row.document).map(({ document: d }) => {
    const row = { path: d.name.split('/documents/')[1].split('/') };
    for (const [name, value] of Object.entries(d.fields ?? {})) row[name] = plain(value);
    return row;
  });
}

// ---------- Numbers ----------

const countBy = (rows, key) => rows.reduce((m, r) => m.set(key(r), (m.get(key(r)) ?? 0) + 1), new Map());
const groupBy = (rows, key) => rows.reduce((m, r) => m.set(key(r), [...(m.get(key(r)) ?? []), r]), new Map());

/** Same rule as the app: late counts as attended, excused is left out. */
function attendance(records = []) {
  const c = countBy(records, (r) => r.status);
  const attended = (c.get('present') ?? 0) + (c.get('late') ?? 0);
  const counted = attended + (c.get('absent') ?? 0);
  return counted ? `${Math.round((attended * 100) / counted)}%` : '–';
}

const day = (date) => date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const fullDate = (date) => (date ? date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '–');

// ---------- Page ----------

/** Text is always set as text, never as HTML: names are typed by users. */
function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function tr(cells) {
  const row = el('tr');
  for (const cell of cells) row.append(cell instanceof Node ? cell : el('td', cell));
  return row;
}

function twoLines(main, small) {
  const cell = el('td', main);
  cell.append(el('small', small));
  return cell;
}

const nothing = (text, columns) => {
  const cell = el('td', text);
  cell.colSpan = columns;
  return tr([cell]);
};

function bars(target, rows, empty) {
  const top = Math.max(1, ...rows.map((r) => r[1]));
  target.replaceChildren(...rows.map(([name, value]) => {
    const item = el('div');
    const row = el('div', undefined, 'row');
    row.append(el('span', name), el('span', value.toLocaleString('en')));
    const bar = el('div', undefined, 'bar');
    bar.style.width = `${(value / top) * 100}%`;
    item.append(row, bar);
    return item;
  }));
  if (!rows.length) target.append(el('p', empty, 'soft'));
}

function showDays(users) {
  const byDay = groupBy(users.filter((u) => u.createdAt), (u) => u.createdAt.toDateString());
  const days = Array.from({ length: 30 }, (_, i) => {
    const date = new Date();
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() - 29 + i);
    return { date, people: byDay.get(date.toDateString()) ?? [] };
  });
  const top = Math.max(1, ...days.map((d) => d.people.length));
  const total = days.reduce((sum, d) => sum + d.people.length, 0);
  $('days').setAttribute('aria-label', `${total} sign-ups in the last 30 days. Every sign-up date is in the table below.`);
  $('firstDay').textContent = day(days[0].date);
  $('peak').textContent = total ? `Busiest day: ${top}` : 'No sign-ups yet';
  $('days').replaceChildren(...days.map((d) => {
    const slot = el('i');
    if (d.people.length) {
      const bar = el('b');
      bar.style.height = `${(d.people.length / top) * 100}%`;
      slot.append(bar);
    }
    slot.addEventListener('pointerenter', () => {
      const students = d.people.filter((p) => p.role === 'student').length;
      const tip = $('tip');
      tip.textContent = `${day(d.date)}: students ${students}, lecturers ${d.people.length - students}`;
      tip.hidden = false;
      const box = slot.getBoundingClientRect();
      tip.style.left = `${Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, box.left + box.width / 2 - tip.offsetWidth / 2))}px`;
      tip.style.top = `${box.top - 40}px`;
    });
    slot.addEventListener('pointerleave', () => { $('tip').hidden = true; });
    return slot;
  }));
}

function showPeople() {
  const words = $('search').value.trim().toLowerCase();
  const role = $('role').value;
  const found = people.filter((p) => (!role || p.role === role)
    && [p.name, p.email, p.studentId].some((text) => (text ?? '').toLowerCase().includes(words)));
  $('peopleCount').textContent = `${found.length} ${found.length === 1 ? 'person' : 'people'}, newest first`;
  $('people').replaceChildren(...found.slice(0, shown).map((p) => {
    const student = p.role === 'student';
    return tr([
      twoLines(p.name, p.email),
      student ? 'Student' : 'Lecturer',
      student ? DEPARTMENTS[p.department] ?? p.department ?? '–' : FACULTIES[p.faculty] ?? p.faculty ?? '–',
      student ? [`Year ${p.year}`, p.section && `Section ${p.section}`].filter(Boolean).join(', ') : '–',
      p.studentId ?? '–',
      el('td', p.courses, 'n'),
      el('td', p.attendance, 'n'),
      fullDate(p.createdAt),
    ]);
  }));
  if (!found.length) $('people').append(nothing(people.length ? 'Nobody matches. Try a shorter search.' : 'Nobody has signed up yet.', 8));
  $('more').hidden = found.length <= shown;
}

async function load() {
  $('refresh').disabled = true;
  $('message').textContent = 'Loading…';
  try {
    const [users, courses, sessions, members, records] = await Promise.all([
      read('users', ['name', 'email', 'role', 'faculty', 'department', 'year', 'section', 'studentId', 'createdAt']),
      read('courses', ['name', 'code', 'lecturerUid', 'lecturerName']),
      read('sessions', ['courseId', 'startedAt']),
      read('members', ['uid'], true),
      read('records', ['studentUid', 'courseId', 'status'], true),
    ]);
    const joined = countBy(members, (m) => m.uid);
    const inCourse = countBy(members, (m) => m.path[1]);
    const taught = countBy(courses, (c) => c.lecturerUid);
    const byStudent = groupBy(records, (r) => r.studentUid);
    const byCourse = groupBy(records, (r) => r.courseId);
    const held = groupBy(sessions, (s) => s.courseId);

    people = users.map((u) => {
      const uid = u.path[1];
      const student = u.role === 'student';
      return { ...u, courses: (student ? joined : taught).get(uid) ?? 0, attendance: student ? attendance(byStudent.get(uid)) : '–' };
    }).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
    const students = people.filter((p) => p.role === 'student');

    $('numbers').replaceChildren(...[
      ['Students', students.length], ['Lecturers', people.length - students.length], ['Courses', courses.length],
      ['Attendance sessions', sessions.length], ['Average attendance', attendance(records)],
    ].map(([name, value]) => {
      const box = el('div');
      box.append(el('dt', name), el('dd', value.toLocaleString('en')));
      return box;
    }));

    showDays(people);
    const departments = [...countBy(students, (s) => DEPARTMENTS[s.department] ?? s.department ?? 'Not set')].sort((a, b) => b[1] - a[1]);
    const other = departments.slice(7).reduce((sum, d) => sum + d[1], 0);
    bars($('departments'), other ? [...departments.slice(0, 7), ['All others', other]] : departments, 'No students yet.');
    const results = countBy(records, (r) => r.status);
    bars($('results'), records.length ? [['Present', 'present'], ['Late', 'late'], ['Absent', 'absent'], ['Excused', 'excused']].map(([name, key]) => [name, results.get(key) ?? 0]) : [], 'No attendance taken yet.');
    $('resultsNote').textContent = records.length ? 'Late counts as attended. Excused is left out of the percentage.' : '';
    shown = PAGE;
    showPeople();

    $('courses').replaceChildren(...courses.map((c) => ({ ...c, id: c.path[1], sessions: held.get(c.path[1]) ?? [] }))
      .sort((a, b) => b.sessions.length - a.sessions.length || a.name.localeCompare(b.name))
      .map((c) => tr([
        twoLines(c.name, c.code), c.lecturerName, el('td', inCourse.get(c.id) ?? 0, 'n'), el('td', c.sessions.length, 'n'),
        el('td', attendance(byCourse.get(c.id)), 'n'),
        fullDate(c.sessions.map((s) => s.startedAt).filter(Boolean).sort((a, b) => b - a)[0]),
      ])));
    if (!courses.length) $('courses').append(nothing('No courses yet.', 6));

    const cut = [users, courses, sessions, members, records].some((rows) => rows.length === MAX_ROWS);
    $('updated').textContent = `Updated ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.${cut ? ` There is more data than this page reads (${MAX_ROWS.toLocaleString('en')} of each kind), so these numbers are too low.` : ''}`;
    $('message').textContent = '';
    $('login').hidden = true;
    $('tools').hidden = false;
    $('refresh').hidden = false;
    $('stats').hidden = false;
  } catch (e) {
    if (e.status === 403) {
      signOut();
      throw new Problem('This account can’t see the stats. Its email must be confirmed and on the admin list in Firebase.');
    }
    if (e.status === 429) throw new Problem('Firebase’s free daily limit is used up. Try again tomorrow.');
    throw e instanceof Problem ? e : new Problem('The stats could not load. Try again.');
  } finally {
    $('refresh').disabled = false;
  }
}

function signOut() {
  sessionStorage.removeItem('tick');
  idToken = null;
  people = [];
  for (const id of ['people', 'courses', 'numbers', 'days', 'departments', 'results']) $(id).replaceChildren();
  $('search').value = '';
  $('password').value = '';
  $('message').textContent = '';
  $('stats').hidden = true;
  $('tools').hidden = true;
  $('login').hidden = false;
}

async function attempt(...steps) {
  try {
    for (const step of steps) await step();
  } catch (e) {
    $('message').textContent = e instanceof Problem ? e.message : 'Something went wrong. Try again.';
    if ($('stats').hidden) {
      $('login').hidden = false;
      $('tools').hidden = true;
    }
  }
}

$('login').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('signin').disabled = true;
  await attempt(() => signIn($('email').value.trim(), $('password').value), load);
  $('password').value = '';
  $('signin').disabled = false;
});
$('refresh').addEventListener('click', () => attempt(renewSignIn, load));
$('signout').addEventListener('click', signOut);
$('search').addEventListener('input', () => { shown = PAGE; showPeople(); });
$('role').addEventListener('change', () => { shown = PAGE; showPeople(); });
$('more').addEventListener('click', () => { shown += PAGE; showPeople(); });

if (sessionStorage.getItem('tick')) attempt(renewSignIn, load);
else $('login').hidden = false;
