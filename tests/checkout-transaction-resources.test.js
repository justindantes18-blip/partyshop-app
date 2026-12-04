const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
function transactionHarness({ commitError = false, releaseError = false } = {}) {
  const calls = [];
  const connection = {
    beginTransaction(callback) { calls.push('begin'); callback(); },
    commit(callback) { calls.push('commit'); callback(commitError ? new Error('commit failed') : null); },
    rollback(callback) { calls.push('rollback'); callback(); },
    query(sql, params, callback) {
      calls.push(`${sql.includes('GET_LOCK') ? 'lock' : 'unlock'}:${params[0]}`);
      callback(null, sql.includes('GET_LOCK') ? [{ acquired: 1 }] : [{ released: releaseError ? 0 : 1 }]);
    },
    release() { calls.push('release'); }, destroy() { calls.push('destroy'); }
  };
  const context = vm.createContext({ module: { exports: {} }, require: name => name === '../../db'
    ? { getConnection: callback => callback(null, connection) }
    : { logServerError: () => calls.push('logged') } });
  vm.runInContext(fs.readFileSync('src/database/transaction.js', 'utf8'), context);
  return { ...context.module.exports, calls };
}
test('committed callbacks run only after sorted advisory locks and connection are released', async () => {
  const { withDbTransaction, runAfterTransactionCommit, calls } = transactionHarness();
  const result = await withDbTransaction(async connection => {
    runAfterTransactionCommit(connection, async () => { calls.push('callback'); });
    return 42;
  }, { advisoryLocks: ['z', 'a', 'a'] });
  assert.equal(result, 42);
  assert.deepEqual(calls, ['begin', 'lock:a', 'lock:z', 'commit', 'unlock:z', 'unlock:a', 'release', 'callback']);
});
test('commit failure rolls back, releases resources, and never publishes callbacks', async () => {
  const { withDbTransaction, runAfterTransactionCommit, calls } = transactionHarness({ commitError: true });
  await assert.rejects(withDbTransaction(connection => {
    runAfterTransactionCommit(connection, () => calls.push('callback'));
  }, { advisoryLocks: ['a'] }), /commit failed/);
  assert.deepEqual(calls, ['begin', 'lock:a', 'commit', 'rollback', 'unlock:a', 'release']);
});
test('uncertain advisory release destroys the connection; callback failure cannot roll back committed data', async () => {
  const { withDbTransaction, runAfterTransactionCommit, calls } = transactionHarness({ releaseError: true });
  await withDbTransaction(connection => {
    runAfterTransactionCommit(connection, () => { throw new Error('publisher failed'); });
  }, { advisoryLocks: ['a'] });
  assert.deepEqual(calls, ['begin', 'lock:a', 'commit', 'unlock:a', 'destroy', 'logged']);
});
