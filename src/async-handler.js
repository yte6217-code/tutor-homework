'use strict';

/**
 * Express 4 는 async 핸들러에서 던진 오류를 자동으로 잡지 못해요.
 * async 라우트 핸들러를 이 헬퍼로 감싸면 오류가 Express 오류 처리기(next(err))로 전달됩니다.
 */
module.exports = function asyncHandler(fn) {
  return function wrapped(req, res, next) {
    try {
      Promise.resolve(fn(req, res, next)).catch(next);
    } catch (err) {
      next(err);
    }
  };
};
