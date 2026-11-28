import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// SQLite never receives plaintext credentials. AgentRegistry persists only SHA-256 key hashes.
export class SqlitePersistence {
  #db;

  constructor(filename) {
    if (!filename || typeof filename !== 'string') throw new Error('A SQLite database path is required.');
    if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true });
    this.#db = new DatabaseSync(filename);
    this.#db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS agents (agent_id TEXT PRIMARY KEY, agent_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS agent_keys (key_hash TEXT PRIMARY KEY, agent_id TEXT NOT NULL REFERENCES agents(agent_id));
      CREATE TABLE IF NOT EXISTS decisions (decision_id TEXT PRIMARY KEY, created_at TEXT NOT NULL, record_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ledger_events (sequence INTEGER PRIMARY KEY, event_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS budget_state (id INTEGER PRIMARY KEY CHECK (id = 1), state_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS policy_state (id INTEGER PRIMARY KEY CHECK (id = 1), state_json TEXT NOT NULL);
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

  close() {
    this.#db.close();
  }
}
