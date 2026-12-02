export class WorkforceInputError extends Error {}

function record(value, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new WorkforceInputError(`${path} must be an object.`);
  }
  return value;
}

function rows(value, path, limit) {
  if (!Array.isArray(value) || value.length > limit) {
    throw new WorkforceInputError(`${path} must be an array with at most ${limit} entries.`);
  }
  return value;
}

function field(value, path, required = false) {
  const text = value == null ? '' : value;
  if (typeof text !== 'string' || text.length > 200 || (required && !text.trim())) {
    throw new WorkforceInputError(`${path} must be ${required ? 'a nonempty' : 'a'} string of at most 200 characters.`);
  }
  return text.trim();
}

function address(value, path) {
  const email = field(value, path).toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+$/.test(email)) {
    throw new WorkforceInputError(`${path} must be an email address.`);
  }
  return email;
}

const departmentKey = (text) => text.toLowerCase().replace(/\s+/g, ' ');
export const MAX_SAVED_ACCOUNTS = 1_000;
// Accounts that may be matched to a person: active, or with no status reported. Used for suggestions and conflicts alike.
const eligibleStatuses = ['active', 'unknown'];
const MAX_VISIBLE_CANDIDATES = 10;
const rosterFields = new Set(['id', 'email', 'aliases', 'fullName', 'firstName', 'lastName', 'department', 'startDate',
  'employmentStatus', 'endDate', 'managerId', 'managerEmail']);
const employmentStatuses = new Map([
  ['active', 'active'], ['on_leave', 'on_leave'], ['leaver', 'leaver'], ['terminated', 'leaver'], ['unknown', 'unknown']
]);

function parseDate(value, format) {
  if (!value) return null;
  let date = value;
  if (format !== 'iso') {
    const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
    if (!match) return null;
    const [, first, second, year] = match;
    const [month, day] = format === 'dmy' ? [second, first] : [first, second];
    date = `${year}-${month}-${day}`;
  }
  if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : null;
}

function readPerson(value, index, dateFormat, departmentAliases, fields) {
  const path = `people[${index}]`;
  const row = record(value, path);
  const read = (name) => {
    const column = fields.get(name) ?? name;
    return Object.hasOwn(row, column) ? row[column] : undefined;
  };
  const id = field(read('id'), `${path}.id`, true);
  const nameParts = [field(read('firstName'), `${path}.firstName`), field(read('lastName'), `${path}.lastName`)].filter(Boolean);
  const name = field(read('fullName'), `${path}.fullName`) || nameParts.join(' ') || id;
  const email = address(read('email'), `${path}.email`);
  const aliases = rows(read('aliases') ?? [], `${path}.aliases`, 20).map((alias, position) => address(alias, `${path}.aliases[${position}]`));
  const rawDepartment = field(read('department'), `${path}.department`);
  const department = departmentAliases.get(departmentKey(rawDepartment)) ?? (rawDepartment || null);
  const rawStartDate = field(read('startDate'), `${path}.startDate`);
  const startDate = parseDate(rawStartDate, dateFormat);
  const rawEndDate = field(read('endDate'), `${path}.endDate`);
  const endDate = parseDate(rawEndDate, dateFormat);
  const rawEmploymentStatus = field(read('employmentStatus'), `${path}.employmentStatus`);
  const employmentStatus = employmentStatuses.get(rawEmploymentStatus.toLowerCase().replace(/[\s-]+/g, '_'));
  const issues = [];
  if (rawStartDate && !startDate) issues.push('Start date is invalid for the selected format.');
  if (rawEndDate && !endDate) issues.push('End date is invalid for the selected format.');
  if (rawEmploymentStatus && !employmentStatus) issues.push('Employment status is not recognized.');
  return {
    id, name, email, aliases, issues,
    department: { raw: rawDepartment || null, value: department, source: 'HR roster', field: fields.get('department') ?? 'department' },
    startDate: { raw: rawStartDate || null, value: startDate, format: dateFormat, field: fields.get('startDate') ?? 'startDate' },
    endDate: { raw: rawEndDate || null, value: endDate, format: dateFormat, field: fields.get('endDate') ?? 'endDate' },
    employmentStatus: { raw: rawEmploymentStatus || null, value: employmentStatus ?? 'unknown', field: fields.get('employmentStatus') ?? 'employmentStatus' },
    managerId: field(read('managerId'), `${path}.managerId`),
    managerEmail: address(read('managerEmail'), `${path}.managerEmail`)
  };
}

function resolveManager(person, peopleById, peopleByEmail) {
  const { managerId, managerEmail } = person;
  if (!managerId && !managerEmail) return null;
  const idMatch = managerId && peopleById.get(managerId);
  const emailMatches = managerEmail && peopleByEmail.get(managerEmail);
  const emailMatch = emailMatches?.size === 1 ? emailMatches.values().next().value : null;
  const manager = idMatch || emailMatch;
  if ((managerId && !idMatch) || (managerEmail && !emailMatch) ||
    (idMatch && emailMatch && idMatch !== emailMatch) || manager?.id === person.id) {
    person.issues.push('Manager references need review.');
    return null;
  }
  return { id: manager.id, name: manager.name, source: 'HR roster' };
}

export function previewWorkforce(input, slackSnapshot) {
  const { people, accounts, dateFormat = 'iso', departmentAliases = {}, hrFields = {} } = input;
  if (slackSnapshot?.accounts.length > MAX_SAVED_ACCOUNTS) {
    throw new WorkforceInputError(`This preview supports up to ${MAX_SAVED_ACCOUNTS.toLocaleString('en-US')} accounts from one Slack read.`);
  }
  if (!['iso', 'dmy', 'mdy'].includes(dateFormat)) {
    throw new WorkforceInputError('dateFormat must be iso, dmy, or mdy.');
  }
  const departments = new Map();
  for (const [alias, value] of Object.entries(record(departmentAliases, 'departmentAliases'))) {
    const key = departmentKey(field(alias, 'Department alias', true));
    if (departments.has(key)) throw new WorkforceInputError('Department aliases must be distinct.');
    departments.set(key, field(value, 'Canonical department', true));
  }

  const fields = new Map();
  for (const [fieldName, column] of Object.entries(record(hrFields, 'hrFields'))) {
    if (!rosterFields.has(fieldName)) throw new WorkforceInputError('hrFields contains an unsupported roster field.');
    fields.set(fieldName, field(column, 'Roster column', true));
  }

  const roster = rows(people, 'people', 200).map((row, index) => readPerson(row, index, dateFormat, departments, fields));
  const peopleById = new Map();
  const peopleByEmail = new Map();
  for (const person of roster) {
    if (peopleById.has(person.id)) throw new WorkforceInputError('Person IDs must be unique.');
    peopleById.set(person.id, person);
    for (const email of [person.email, ...person.aliases].filter(Boolean)) {
      if (!peopleByEmail.has(email)) peopleByEmail.set(email, new Set());
      peopleByEmail.get(email).add(person);
    }
  }

  const accountKeys = new Set();
  const todayUtc = new Date().toISOString().slice(0, 10);
  const supplied = rows(accounts === undefined && slackSnapshot ? [] : accounts, 'accounts', 200)
    .filter((row) => !slackSnapshot || (typeof row?.connection === 'string' ? row.connection.trim() : '') !== slackSnapshot.connection);
  const observed = slackSnapshot?.accounts ?? [];
  const activeAccountsByPerson = new Map();
  const matchKey = (connection, personId) => JSON.stringify([connection, personId]);
  const accountPreview = [...supplied, ...observed].map((value, index) => {
    const path = `accounts[${index}]`;
    const row = record(value, path);
    const connection = field(row.connection, `${path}.connection`, true);
    const id = field(row.id, `${path}.id`, true);
    const email = address(row.email, `${path}.email`);
    const accountStatus = field(row.status, `${path}.status`) || 'unknown';
    if (!['unknown', 'active', 'deleted', 'bot', 'invited', 'external', 'profile_only'].includes(accountStatus)) {
      throw new WorkforceInputError(`${path}.status is not supported.`);
    }
    const rawDepartment = field(row.department, `${path}.department`);
    const accountKey = JSON.stringify([connection, id]);
    if (accountKeys.has(accountKey)) throw new WorkforceInputError('Account IDs must be unique within each connection.');
    accountKeys.add(accountKey);

    const people = [...(peopleByEmail.get(email) ?? [])];
    const candidate = people.length === 1 && eligibleStatuses.includes(accountStatus) ? people[0] : null;
    const issues = [];
    if (accountStatus === 'bot') issues.push('This is a bot account and needs separate review.');
    // 'deleted' also covers a suspended account. Say "deactivated" only when the record confirms it.
    if (accountStatus === 'deleted') {
      issues.push(row.deactivated === true ? 'This account is deactivated and needs separate review.'
        : 'This account is suspended or removed, and the app has not confirmed deactivation. It needs separate review.');
    }
    if (accountStatus === 'invited') issues.push('This invitation has not been accepted and needs separate review.');
    if (accountStatus === 'external') issues.push('This account is external and needs separate review.');
    if (accountStatus === 'profile_only') issues.push('This is a profile-only account and needs separate review.');
    if (!email) issues.push('No account email was observed.');
    else if (!people.length) issues.push('No roster email or alias matched.');
    else if (people.length > 1) issues.push('More than one person has this email or alias.');
    const canonical = departments.get(departmentKey(rawDepartment)) ?? rawDepartment;
    const departmentConflict = canonical && candidate?.department.value &&
      departmentKey(canonical) !== departmentKey(candidate.department.value);
    if (departmentConflict) issues.push('App department disagrees with the HR roster.');
    const account = {
      connection, id, email, accountStatus, status: candidate && !departmentConflict ? 'suggested' : 'needs_review',
      candidates: people.slice(0, MAX_VISIBLE_CANDIDATES).map(({ id, name }) => ({ id, name })),
      candidateCount: people.length,
      evidence: candidate ? (candidate.email === email ? 'Primary email' : 'Roster alias') : null,
      department: { observed: rawDepartment || null, normalized: canonical || null }, issues,
      source: index < supplied.length ? 'supplied' : 'slack'
    };
    if (eligibleStatuses.includes(accountStatus)) {
      for (const person of people) {
        const key = matchKey(connection, person.id);
        activeAccountsByPerson.set(key, (activeAccountsByPerson.get(key) ?? 0) + 1);
      }
    }
    return account;
  });

  for (const account of accountPreview) {
    if (!eligibleStatuses.includes(account.accountStatus)) continue;
    if ([...(peopleByEmail.get(account.email) ?? [])].some(({ id }) => activeAccountsByPerson.get(matchKey(account.connection, id)) > 1)) {
      account.status = 'needs_review';
      account.issues.push('More than one active account in this connection may belong to this person.');
      continue;
    }
    if (account.status !== 'suggested') continue;
    // A departure is reported only for an account known to be active, not one whose status is unknown.
    if (account.accountStatus !== 'active') continue;
    const person = peopleById.get(account.candidates[0].id);
    if (person.employmentStatus.value === 'leaver' &&
        (!person.endDate.raw || (person.endDate.value && person.endDate.value < todayUtc))) {
      account.departure = { endDate: person.endDate.value };
      const source = account.source === 'slack' ? 'Slack observed this account as active' : 'the supplied account is marked active';
      account.issues.push(`The roster marks this person as departed and ${source}.`);
    }
  }

  return {
    people: roster.map((person) => {
      const { id, name, email, department, startDate, endDate, employmentStatus, issues } = person;
      return { id, name, email, department, startDate, endDate, employmentStatus, manager: resolveManager(person, peopleById, peopleByEmail), issues };
    }),
    accounts: accountPreview,
    slackRead: slackSnapshot ? { workspace: slackSnapshot.workspace, observedAt: slackSnapshot.observedAt } : null
  };
}
