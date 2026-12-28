'use strict';

/**
 * 데이터베이스 파사드
 * -------------------
 * - `DATABASE_URL` 이 있으면 PostgreSQL(Supabase) 엔진(`src/db/pg.js`)을 사용합니다.
 * - 없으면 기존 `better-sqlite3` 로컬 DB(`src/db/sqlite.js`)를 그대로 사용합니다.
 *
 * 두 엔진은 같은 함수 이름을 제공해요. SQLite 엔진의 함수는 동기 값을 반환하지만
 * 호출하는 쪽은 항상 `await db.함수()` 로 쓰면 두 모드 모두 똑같이 동작합니다.
 */

const databaseUrl = String(process.env.DATABASE_URL || '').trim();

let impl;
if (databaseUrl) {
  const { createPgEngine } = require('./db/pg');
  impl = createPgEngine({ connectionString: databaseUrl });
} else {
  impl = require('./db/sqlite');
}

/** 가벼운 DB 연결 확인 (SELECT 1). 실패해도 예외를 던지지 않고 상태 객체로 돌려줍니다. */
async function health() {
  try {
    await impl.ping();
    return { ok: true, engine: impl.engine };
  } catch (err) {
    return {
      ok: false,
      engine: impl.engine,
      error: String((err && err.message) || err).slice(0, 200)
    };
  }
}

module.exports = {
  ...impl,
  engine: impl.engine,
  health
};
