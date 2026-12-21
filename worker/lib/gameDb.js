// worker/lib/gameDb.js — 게임 회원 계정 D1 저장소 (Notion GAME_USERS 대체, 2026-07-06).
//
// 회원 데이터(게임데이터 JSON 블롭)를 game_users 테이블 game_data TEXT(무캡)에 저장 → 노션
// rich_text 2000자 트림 한계 제거. 조회 키=(provider, social_id) UNIQUE, id=UUID(게임 JWT sub).
//
// parseGameUserRow는 순수(테스트 용이). DB 함수는 D1Database(env.GAME_DB)를 받는다.
import { mergeGameData } from './gameDataMerge.js';
import { GameDataSchema, IncomingGameDataSchema, GAME_NICKNAME_MAX, GameNicknameSchema } from './schemas.js';

// 소셜 표시 이름은 첫 로그인 기본값으로만 쓴다. 구버전의 긴 이름도 읽을 때
// 같은 범위로 맞춰서 이후 기록 동기화에 방해되지 않게 한다.
function profileNickname(value) {
  if (typeof value !== 'string') return null;
  const short = value.trim().slice(0, GAME_NICKNAME_MAX).replace(/[\uD800-\uDBFF]$/, '');
  const parsed = GameNicknameSchema.safeParse(short);
  return parsed.success ? parsed.data : null;
}

// D1 행 → 앱 유저 객체. game_data JSON 파싱(깨지면 {}).
export function parseGameUserRow(row) {
  if (!row) return null;
  let gameData = {};
  try { gameData = row.game_data ? JSON.parse(row.game_data) : {}; } catch { /* noop */ }
  return {
    id: row.id,
    provider: row.provider,
    nickname: profileNickname(row.nickname),
    gameData,
  };
}

// 소셜 신원으로 find-or-create (upsert, 레이스 안전). 있으면 최종접속 갱신·기존 닉네임 보존, 없으면 새 UUID 생성.
// ON CONFLICT(provider, social_id)로 동시 로그인 중복 INSERT 방지. RETURNING으로 최종 행 반환.
export async function findOrCreateGameUser(db, provider, socialId, nickname) {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const row = await db.prepare(
    `INSERT INTO game_users (id, provider, social_id, nickname, game_data, created_at, last_seen_at)
     VALUES (?, ?, ?, ?, '{}', ?, ?)
     ON CONFLICT(provider, social_id) DO UPDATE SET
       last_seen_at = excluded.last_seen_at,
       nickname = COALESCE(NULLIF(game_users.nickname, ''), excluded.nickname)
     RETURNING id, provider, nickname, game_data`,
  ).bind(id, provider, socialId, profileNickname(nickname), now, now).first();
  return parseGameUserRow(row);
}

// 탈퇴 본인 확인은 기존 회원을 조회만 한다. 다른 계정을 선택해도 가입·접속 기록을 만들지 않는다.
export async function findExistingGameUser(db, provider, socialId) {
  return db.prepare('SELECT id FROM game_users WHERE provider = ? AND social_id = ?')
    .bind(provider, socialId).first();
}

// id(=JWT sub)로 조회. 없으면 null.
export async function getGameUserById(db, id) {
  const row = await db.prepare('SELECT id, provider, nickname, game_data FROM game_users WHERE id = ?').bind(id).first();
  return parseGameUserRow(row);
}

// 읽은 사본과 같은 행에만 저장한다(CAS). 경합 시 최신 행과 다시 병합하므로
// 기기 A의 저장 직후 기기 B가 이전 사본으로 UPDATE해도 A의 진행도를 잃지 않는다.
export async function updateGameData(db, id, gameDataObj, nickname) {
  const incoming = IncomingGameDataSchema.safeParse(gameDataObj);
  if (!incoming.success) throw Object.assign(new Error('게임 기록의 수치나 날짜를 확인해주세요. 기존 기록은 유지됩니다.'), { status: 400 });
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const row = await db.prepare('SELECT * FROM game_users WHERE id = ?').bind(id).first();
    if (!row) return { meta: { changes: 0 } };
    let existing;
    try { existing = row.game_data ? JSON.parse(row.game_data) : {}; }
    catch { throw Object.assign(new Error('기존 게임 기록을 확인할 수 없습니다. 기록은 유지됩니다.'), { status: 409 }); }
    const stored = GameDataSchema.safeParse(existing);
    if (!stored.success) throw Object.assign(new Error('기존 게임 기록을 확인할 수 없습니다. 기록은 유지됩니다.'), { status: 409 });
    const gameData = mergeGameData(stored.data, incoming.data);
    const json = JSON.stringify(gameData);
    if (json.length > 100000 || !GameDataSchema.safeParse(gameData).success) {
      throw Object.assign(new Error('게임 기록을 합칠 수 없습니다. 기존 기록은 유지됩니다.'), { status: 413 });
    }
    const res = await db.prepare(
      'UPDATE game_users SET game_data = ?, last_seen_at = ?, nickname = COALESCE(?, nickname) WHERE id = ? AND game_data IS ?',
    ).bind(json, new Date().toISOString(), nickname || null, id, row.game_data).run();
    if (res?.meta?.changes > 0) return { ...res, gameData };
  }
  throw Object.assign(new Error('다른 기기에서 기록을 저장 중입니다. 잠시 후 다시 시도해주세요.'), { status: 409 });
}

// 계정 삭제(회원 탈퇴) — 행 자체를 지운다. 다시 로그인하면 findOrCreateGameUser가 새 행을 만든다.
// 호출부(DELETE /game/me)에서 활성 세션과 동일 계정의 일회성 재인증 증명을 모두 확인한 뒤 호출한다.
export async function deleteGameUser(db, id) {
  return db.prepare('DELETE FROM game_users WHERE id = ?').bind(id).run();
}
