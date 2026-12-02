import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const workforceWorkspaceIdPattern = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const BUSY_TIMEOUT_MS = 1_000;

// True when SQLite refused a write because another connection held the lock (SQLITE_BUSY or SQLITE_LOCKED).
export const isStoreBusyError = (error) => error?.code === 'ERR_SQLITE_ERROR' && (error.errcode === 5 || error.errcode === 6);

// SQLite never receives plaintext credentials. AgentRegistry persists only SHA-256 key hashes.
export class SqlitePersistence {
  #db;

  constructor(filename, { workforceWorkspaceId = null } = {}) {
    if (!filename || typeof filename !== 'string') throw new Error('A SQLite database path is required.');
    if (workforceWorkspaceId !== null &&
        (typeof workforceWorkspaceId !== 'string' || !workforceWorkspaceIdPattern.test(workforceWorkspaceId))) {
      throw new Error('A valid local workforce workspace ID is required.');
    }
    if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true });
    this.#db = new DatabaseSync(filename);
    try {
      // Wait briefly for another process that holds the write lock instead of failing at once. Bounded, so a stuck lock still surfaces.
      this.#db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
      this.#db.exec('BEGIN IMMEDIATE');
      const binding = this.#db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'workforce_store_binding'").get();
      if (workforceWorkspaceId !== null) {
        if (binding) {
          const existing = this.#db.prepare('SELECT workspace_id FROM workforce_store_binding WHERE id = 1').get();
          if (existing?.workspace_id !== workforceWorkspaceId) {
            throw new Error('The workforce database belongs to a different workspace.');
          }
        } else {
          const existing = this.#db.prepare("SELECT 1 FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' LIMIT 1").get();
          if (existing) throw new Error('Choose an empty file for a new dedicated workforce database.');
          this.#db.exec(`CREATE TABLE workforce_store_binding (
            id INTEGER PRIMARY KEY CHECK (id = 1), workspace_id TEXT NOT NULL
          )`);
          this.#db.prepare('INSERT INTO workforce_store_binding (id, workspace_id) VALUES (1, ?)').run(workforceWorkspaceId);
        }
      } else {
        if (binding) throw new Error('This database is dedicated to a workforce workspace.');
        this.#initializeAgentTables();
      }
      this.#initializeWorkforceTables();
      this.#db.exec('COMMIT');
      this.#db.exec('PRAGMA journal_mode = WAL');
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }

  #initializeAgentTables() {
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS agents (agent_id TEXT PRIMARY KEY, agent_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS agent_keys (key_hash TEXT PRIMARY KEY, agent_id TEXT NOT NULL REFERENCES agents(agent_id));
      CREATE TABLE IF NOT EXISTS decisions (decision_id TEXT PRIMARY KEY, created_at TEXT NOT NULL, record_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ledger_events (sequence INTEGER PRIMARY KEY, event_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS budget_state (id INTEGER PRIMARY KEY CHECK (id = 1), state_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS policy_state (id INTEGER PRIMARY KEY CHECK (id = 1), state_json TEXT NOT NULL);
    `);
  }

  #initializeWorkforceTables() {
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS slack_observation (id INTEGER PRIMARY KEY CHECK (id = 1), state_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS slack_retired_observations (
        id INTEGER PRIMARY KEY, retired_at TEXT NOT NULL, snapshot_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS workforce_links (
        connection TEXT NOT NULL, account_id TEXT NOT NULL, record_json TEXT NOT NULL,
        PRIMARY KEY (connection, account_id)
      );
      CREATE TABLE IF NOT EXISTS workforce_offboarding_tasks (
        connection TEXT NOT NULL, account_id TEXT NOT NULL, record_json TEXT NOT NULL,
        PRIMARY KEY (connection, account_id)
      );
      CREATE TABLE IF NOT EXISTS workforce_offboarding_events (
        id INTEGER PRIMARY KEY, connection TEXT NOT NULL, account_id TEXT NOT NULL, event_json TEXT NOT NULL
      );
    `);
  }

  loadAgents() {
    return this.#db.prepare('SELECT agent_json FROM agents ORDER BY agent_id').all().map(({ agent_json }) => JSON.parse(agent_json));
  }

  loadKeyHashes() {
    return this.#db.prepare('SELECT key_hash, agent_id FROM agent_keys').all().map(({ key_hash, agent_id }) => [key_hash, agent_id]);
  }

  saveAgent(agent) {
    this.#db.prepare('INSERT INTO agents (agent_id, agent_json) VALUES (?, ?) ON CONFLICT(agent_id) DO UPDATE SET agent_json = excluded.agent_json')
      .run(agent.agentId, JSON.stringify(agent));
  }

  saveKeyHash(keyHash, agentId) {
    this.#db.prepare('INSERT INTO agent_keys (key_hash, agent_id) VALUES (?, ?)').run(keyHash, agentId);
  }

  loadDecisions(limit) {
    return this.#db.prepare('SELECT record_json FROM decisions ORDER BY created_at DESC LIMIT ?').all(limit)
      .map(({ record_json }) => JSON.parse(record_json)).reverse();
  }

  saveDecision(record) {
    this.#db.prepare('INSERT INTO decisions (decision_id, created_at, record_json) VALUES (?, ?, ?) ON CONFLICT(decision_id) DO UPDATE SET record_json = excluded.record_json')
      .run(record.decision.decisionId, record.createdAt, JSON.stringify(record));
  }

  deleteDecision(decisionId) {
    this.#db.prepare('DELETE FROM decisions WHERE decision_id = ?').run(decisionId);
  }

  loadLedger() {
    return this.#db.prepare('SELECT event_json FROM ledger_events ORDER BY sequence').all().map(({ event_json }) => JSON.parse(event_json));
  }

  appendLedger(event) {
    this.#db.prepare('INSERT INTO ledger_events (sequence, event_json) VALUES (?, ?)').run(event.sequence, JSON.stringify(event));
  }

  loadBudgetState() {
    const row = this.#db.prepare('SELECT state_json FROM budget_state WHERE id = 1').get();
    return row ? JSON.parse(row.state_json) : null;
  }

  saveBudgetState(state) {
    this.#db.prepare('INSERT INTO budget_state (id, state_json) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET state_json = excluded.state_json')
      .run(JSON.stringify(state));
  }

  loadPolicyState() {
    const row = this.#db.prepare('SELECT state_json FROM policy_state WHERE id = 1').get();
    return row ? JSON.parse(row.state_json) : null;
  }

  savePolicyState(state) {
    this.#db.prepare('INSERT INTO policy_state (id, state_json) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET state_json = excluded.state_json')
      .run(JSON.stringify(state));
  }

  loadSlackObservation() {
    const row = this.#db.prepare('SELECT state_json FROM slack_observation WHERE id = 1').get();
    return row ? JSON.parse(row.state_json) : null;
  }

  saveSlackObservation(state, previous) {
    if (previous === null) {
      return this.#db.prepare('INSERT INTO slack_observation (id, state_json) VALUES (1, ?) ON CONFLICT(id) DO NOTHING')
        .run(JSON.stringify(state)).changes === 1;
    }
    return this.#db.prepare('UPDATE slack_observation SET state_json = ? WHERE id = 1 AND state_json = ?')
      .run(JSON.stringify(state), JSON.stringify(previous)).changes === 1;
  }

  retireSlackObservation(state, previous) {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      if (!this.saveSlackObservation(state, previous)) {
        this.#db.exec('ROLLBACK');
        return false;
      }
      this.#db.prepare('INSERT INTO slack_retired_observations (retired_at, snapshot_json) VALUES (?, ?)')
        .run(state.retired.retiredAt, JSON.stringify(previous.snapshot));
      this.#db.exec('COMMIT');
      return true;
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  loadWorkforceLinks(connection) {
    return this.#db.prepare('SELECT record_json FROM workforce_links WHERE connection = ?').all(connection)
      .map(({ record_json }) => JSON.parse(record_json));
  }

  saveWorkforceLink(link, observation) {
    // Require the same read at the point of insertion even if another server shares this database.
    const inserted = this.#db.prepare(`INSERT INTO workforce_links (connection, account_id, record_json)
      SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM slack_observation WHERE id = 1 AND state_json = ?)
      ON CONFLICT (connection, account_id) DO NOTHING`)
      .run(link.connection, link.accountId, JSON.stringify(link), JSON.stringify(observation));
    if (inserted.changes) return link;
    const row = this.#db.prepare(`SELECT record_json FROM workforce_links
      WHERE connection = ? AND account_id = ?
      AND EXISTS (SELECT 1 FROM slack_observation WHERE id = 1 AND state_json = ?)`)
      .get(link.connection, link.accountId, JSON.stringify(observation));
    return row ? JSON.parse(row.record_json) : null;
  }

  loadOffboardingTasks() {
    return this.#db.prepare('SELECT record_json FROM workforce_offboarding_tasks ORDER BY rowid DESC').all()
      .map(({ record_json }) => JSON.parse(record_json));
  }

  getOffboardingTask(connection, accountId) {
    const row = this.#db.prepare('SELECT record_json FROM workforce_offboarding_tasks WHERE connection = ? AND account_id = ?')
      .get(connection, accountId);
    return row ? JSON.parse(row.record_json) : null;
  }

  loadOffboardingEvidence(connection, accountId) {
    // The task and its events change together. Read the link and event history in the same snapshot.
    this.#db.exec('BEGIN');
    try {
      const task = this.getOffboardingTask(connection, accountId);
      const row = task && this.#db.prepare('SELECT record_json FROM workforce_links WHERE connection = ? AND account_id = ?')
        .get(connection, accountId);
      const evidence = task ? {
        task,
        link: row ? JSON.parse(row.record_json) : null,
        events: this.#db.prepare(`SELECT event_json FROM workforce_offboarding_events
          WHERE connection = ? AND account_id = ? ORDER BY id`).all(connection, accountId)
          .map(({ event_json }) => JSON.parse(event_json))
      } : null;
      this.#db.exec('COMMIT');
      return evidence;
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  // A new task and its opening event are saved together. A retry that finds an existing task adds no second event.
  saveOffboardingTask(task, observation, link, openingEvent) {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const inserted = this.#db.prepare(`INSERT INTO workforce_offboarding_tasks (connection, account_id, record_json)
        SELECT ?, ?, ? FROM workforce_links
        WHERE connection = ? AND account_id = ? AND record_json = ?
        AND EXISTS (SELECT 1 FROM slack_observation WHERE id = 1 AND state_json = ?)
        ON CONFLICT (connection, account_id) DO NOTHING`)
        .run(task.connection, task.accountId, JSON.stringify(task), link.connection, link.accountId,
          JSON.stringify(link), JSON.stringify(observation));
      if (inserted.changes) {
        this.#db.prepare('INSERT INTO workforce_offboarding_events (connection, account_id, event_json) VALUES (?, ?, ?)')
          .run(task.connection, task.accountId, JSON.stringify(openingEvent));
      }
      this.#db.exec('COMMIT');
      return inserted.changes ? task : this.getOffboardingTask(task.connection, task.accountId);
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  saveOffboardingEvent(task, previous, event, observation = undefined) {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const updated = this.#db.prepare(`UPDATE workforce_offboarding_tasks SET record_json = ?
        WHERE connection = ? AND account_id = ? AND record_json = ?
        AND (? = 0 OR (SELECT state_json FROM slack_observation WHERE id = 1) IS ?)`)
        .run(JSON.stringify(task), task.connection, task.accountId, JSON.stringify(previous),
          Number(observation !== undefined), observation == null ? null : JSON.stringify(observation));
      if (!updated.changes) {
        this.#db.exec('ROLLBACK');
        return false;
      }
      this.#db.prepare('INSERT INTO workforce_offboarding_events (connection, account_id, event_json) VALUES (?, ?, ?)')
        .run(task.connection, task.accountId, JSON.stringify(event));
      this.#db.exec('COMMIT');
      return true;
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  close() {
    this.#db.close();
  }
}
