/* 과외 숙제 관리 PWA — 프런트엔드 (의존성 없는 바닐라 JS) */
(function () {
  'use strict';

  var DAYS = ['월', '화', '수', '목', '금', '토', '일'];
  var DAYS_FULL = ['월요일', '화요일', '수요일', '목요일', '금요일', '토요일', '일요일'];
  var TOKEN_KEY = 'thp.token';
  var TONES = {
    warm: { label: '기본', msg: '오늘 계획한 숙제 마무리해 주세요.' },
    light: { label: '간단', msg: '오늘 숙제 체크! 인증 올려 주세요.' },
    exam: { label: '수험생', msg: '오늘 계획분만 마무리하고 쉬세요.' }
  };

  var state = {
    token: null,
    me: null,
    role: null,
    tab: 0,
    data: null,
    check: null,
    fingerprint: '',
    selItem: null,
    drafts: {},
    feedback: {},
    newItem: { studentId: null, title: '', method: 'photo' },
    sheet: null,
    renameDraft: '',
    addName: '',
    addError: '',
    lastTone: 'warm',
    flash: null,
    showAllNotifs: false,
    loginCode: '',
    loginError: '',
    loginBusy: false,
    focusLogin: false,
    busyAction: false,
    loading: true,
    loadError: '',
    pushSupported: false,
    pushPermission: 'default',
    pushSubscribed: false,
    pushBusy: false,
    standalone: false,
    isIOS: false,
    installPrompt: null,
    iosDismissed: false,
    installDismissed: false
  };

  /* ================= small helpers ================= */
  function $(id) {
    return document.getElementById(id);
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function ic(name, cls) {
    return '<svg class="ic ' + (cls || '') + '" aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
  }
  function josa(word, withBatchim, withoutBatchim) {
    var s = String(word || '');
    var code = s.charCodeAt(s.length - 1);
    if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 !== 0 ? withBatchim : withoutBatchim;
    return withBatchim;
  }
  function pad2(n) {
    return String(n).padStart(2, '0');
  }
  function methodLabel(m) {
    return m === 'video' ? '영상 인증' : '사진 인증';
  }

  var toastTimer = null;
  function showToast(msg) {
    var el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.classList.remove('show');
    }, 2800);
  }
  function hideToast() {
    var el = $('toast');
    if (!el) return;
    clearTimeout(toastTimer);
    el.classList.remove('show');
  }

  /* ================= date / time helpers ================= */
  function parseDateStr(s) {
    var p = String(s).split('-').map(Number);
    return { y: p[0], m: p[1], d: p[2] };
  }
  function addDaysStr(s, n) {
    var p = parseDateStr(s);
    var dt = new Date(Date.UTC(p.y, p.m - 1, p.d + n));
    return dt.getUTCFullYear() + '-' + pad2(dt.getUTCMonth() + 1) + '-' + pad2(dt.getUTCDate());
  }
  function shortDateStr(s) {
    var p = parseDateStr(s);
    return p.m + '/' + p.d;
  }
  function monthDayStr(s) {
    var p = parseDateStr(s);
    return p.m + '월 ' + p.d + '일';
  }
  function weekRangeLabel(ws) {
    return monthDayStr(ws) + ' ~ ' + monthDayStr(addDaysStr(ws, 6));
  }
  function localDateStr(ts) {
    var d = new Date(ts);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function fmtClock(ts) {
    var d = new Date(ts);
    var h = d.getHours();
    var m = d.getMinutes();
    var ap = h < 12 ? '오전' : '오후';
    var hh = h % 12;
    if (hh === 0) hh = 12;
    return ap + ' ' + hh + ':' + pad2(m);
  }
  function hmToLabel(hm) {
    var p = String(hm).split(':');
    var h = Number(p[0]);
    var m = Number(p[1]);
    var ap = h < 12 ? '오전' : '오후';
    var hh = h % 12;
    if (hh === 0) hh = 12;
    return ap + ' ' + hh + ':' + pad2(m);
  }
  function fmtDateShort(ts) {
    var d = new Date(ts);
    return d.getMonth() + 1 + '월 ' + d.getDate() + '일';
  }
  function fmtRel(ts) {
    var diff = Date.now() - ts;
    if (diff < 60000) return '방금';
    if (diff < 3600000) return Math.floor(diff / 60000) + '분 전';
    if (localDateStr(ts) === localDateStr(Date.now())) return fmtClock(ts);
    if (localDateStr(ts) === localDateStr(Date.now() - 86400000)) return '어제 ' + fmtClock(ts);
    return fmtDateShort(ts);
  }
  function histDateLabel(ts) {
    var today = localDateStr(Date.now());
    if (localDateStr(ts) === today) return '오늘 ' + fmtClock(ts);
    var d = new Date(ts);
    var dow = (d.getDay() + 6) % 7;
    return d.getMonth() + 1 + '월 ' + d.getDate() + '일 ' + DAYS_FULL[dow] + ' ' + fmtClock(ts);
  }
  function dateWithDay(dateStr, dow) {
    return monthDayStr(dateStr) + ' ' + DAYS_FULL[dow];
  }

  /* ================= API ================= */
  function api(path, opts) {
    opts = opts || {};
    var headers = {};
    if (state.token) headers.Authorization = 'Bearer ' + state.token;
    var fetchOpts = { method: opts.method || 'GET', headers: headers };
    if (opts.body instanceof FormData) {
      fetchOpts.body = opts.body;
    } else if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      fetchOpts.body = JSON.stringify(opts.body);
    }
    return fetch(path, fetchOpts).then(function (res) {
      return res
        .json()
        .catch(function () {
          return {};
        })
        .then(function (json) {
          if (!res.ok) {
            var err = new Error(json.error || '요청을 처리하지 못했어요 (' + res.status + ')');
            err.status = res.status;
            err.code = json.code;
            err.data = json;
            if (res.status === 401 && path !== '/api/auth/login') handleUnauthorized();
            throw err;
          }
          return json;
        });
    });
  }

  function handleUnauthorized() {
    clearSession();
    state.loginError = '다시 입장해 주세요. 초대 코드를 입력하면 돼요.';
    state.loading = false;
    render();
  }

  function clearSession() {
    state.token = null;
    state.me = null;
    state.role = null;
    state.data = null;
    state.check = null;
    state.fingerprint = '';
    state.sheet = null;
    state.selItem = null;
    state.tab = 0;
    state.notifications = null;
    try {
      localStorage.removeItem(TOKEN_KEY);
    } catch (e) {}
  }

  /* ================= data loading ================= */
  function loadData() {
    if (state.role === 'teacher') {
      return Promise.all([api('/api/teacher/board'), api('/api/teacher/check')]).then(function (r) {
        state.data = r[0];
        state.check = r[1];
        if (state.newItem.studentId == null && state.data.students.length) {
          state.newItem.studentId = state.data.students[0].id;
        }
      });
    }
    if (state.role === 'student') {
      return api('/api/student/home').then(function (d) {
        state.data = d;
      });
    }
    if (state.role === 'parent') {
      return api('/api/parent/home').then(function (d) {
        state.data = d;
      });
    }
    return Promise.resolve();
  }

  function refresh() {
    return loadData().then(function () {
      state.fingerprint = JSON.stringify([state.data, state.check]);
      render();
    });
  }

  function silentRefresh() {
    if (!state.token || !state.role) return;
    loadData()
      .then(function () {
        var fp = JSON.stringify([state.data, state.check]);
        if (fp !== state.fingerprint) {
          state.fingerprint = fp;
          render();
        }
      })
      .catch(function () {
        /* 조용히 다음 주기에 다시 시도 */
      });
  }

  function applyMe(me) {
    state.me = me;
    state.role = me.role;
    state.tab = 0;
  }

  /* ================= PWA · 웹 푸시 ================= */
  function urlBase64ToUint8Array(base64String) {
    var padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    var base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    var rawData = window.atob(base64);
    var outputArray = new Uint8Array(rawData.length);
    for (var i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
    return outputArray;
  }

  function detectPlatform() {
    var ua = navigator.userAgent || '';
    state.isIOS = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    state.standalone =
      window.navigator.standalone === true ||
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
    try {
      state.iosDismissed = localStorage.getItem('thp.iosDismissed') === '1';
      state.installDismissed = localStorage.getItem('thp.installDismissed') === '1';
    } catch (e) {}
  }

  function refreshPushState() {
    var supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    state.pushSupported = supported;
    if (!supported) {
      state.pushSubscribed = false;
      return Promise.resolve();
    }
    state.pushPermission = Notification.permission;
    return navigator.serviceWorker.ready
      .then(function (reg) {
        return reg.pushManager.getSubscription();
      })
      .then(function (sub) {
        state.pushSubscribed = !!sub;
      })
      .catch(function () {
        state.pushSubscribed = false;
      });
  }

  /** 로그인 직후: 이미 알림 권한이 허용돼 있으면 서버 구독 정보를 조용히 맞춰 둡니다. */
  function syncPushSilently() {
    if (!state.pushSupported || state.role === 'parent') return;
    if (Notification.permission !== 'granted') return;
    if (state.isIOS && !state.standalone) return;
    navigator.serviceWorker.ready
      .then(function (reg) {
        return Promise.all([reg.pushManager.getSubscription(), api('/api/push/key')]).then(function (arr) {
          var existing = arr[0];
          if (existing) return existing;
          return reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(arr[1].publicKey)
          });
        });
      })
      .then(function (sub) {
        return api('/api/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } }).then(function () {
          state.pushSubscribed = true;
        });
      })
      .catch(function () {})
      .then(function () {
        if (isMainScreen()) render();
      });
  }

  function isMainScreen() {
    return !!state.token && !!state.role && !state.sheet && !state.loading;
  }

  function subscribePush() {
    if (state.pushBusy) return;
    if (!state.pushSupported) {
      state.sheet = { type: 'push' };
      render();
      return;
    }
    if (state.isIOS && !state.standalone) {
      state.sheet = { type: 'push' };
      render();
      return;
    }
    if (Notification.permission === 'denied') {
      state.sheet = { type: 'push' };
      render();
      return;
    }
    state.pushBusy = true;
    render();

    var requestPerm =
      Notification.permission === 'granted' ? Promise.resolve('granted') : Notification.requestPermission();

    requestPerm
      .then(function (perm) {
        state.pushPermission = perm;
        if (perm !== 'granted') {
          state.pushBusy = false;
          state.sheet = { type: 'push' };
          render();
          return null;
        }
        return Promise.all([navigator.serviceWorker.ready, api('/api/push/key')])
          .then(function (arr) {
            var reg = arr[0];
            var publicKey = arr[1].publicKey;
            return reg.pushManager.getSubscription().then(function (existing) {
              if (existing) return existing;
              return reg.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: urlBase64ToUint8Array(publicKey)
              });
            });
          })
          .then(function (sub) {
            return api('/api/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } });
          })
          .then(function () {
            state.pushSubscribed = true;
            state.pushBusy = false;
            state.sheet = null;
            showToast('이 폰으로 알림을 받을 수 있어요');
            render();
          });
      })
      .catch(function (err) {
        state.pushBusy = false;
        state.sheet = null;
        showToast((err && err.message) || '알림을 켜지 못했어요.');
        render();
      });
  }

  function sendTestPush() {
    if (state.busyAction) return;
    state.busyAction = true;
    api('/api/push/test', { method: 'POST' })
      .then(function (r) {
        state.busyAction = false;
        if (!r.total) {
          showToast('서버에 이 기기 구독이 없어요. 알림을 껐다가 다시 켜 주세요.');
        } else if (r.sent > 0) {
          showToast('테스트 알림을 보냈어요');
        } else {
          showToast('알림이 전달되지 않았어요 (' + r.failed + '건 실패)');
        }
        render();
      })
      .catch(function (err) {
        state.busyAction = false;
        showToast(err.message);
        render();
      });
  }

  function turnOffPush() {
    if (state.pushBusy) return;
    state.pushBusy = true;
    var endpoint = null;
    navigator.serviceWorker.ready
      .then(function (reg) {
        return reg.pushManager.getSubscription();
      })
      .then(function (sub) {
        if (!sub) return null;
        endpoint = sub.endpoint;
        return sub.unsubscribe();
      })
      .then(function () {
        if (endpoint) return api('/api/push/unsubscribe', { method: 'POST', body: { endpoint: endpoint } });
        return null;
      })
      .then(function () {
        state.pushSubscribed = false;
        state.pushBusy = false;
        state.sheet = null;
        showToast('이 폰의 알림을 껐어요');
        render();
      })
      .catch(function (err) {
        state.pushBusy = false;
        showToast((err && err.message) || '알림을 끄지 못했어요.');
        render();
      });
  }

  /* ================= render: boot & login ================= */
  function bootHTML() {
    if (state.loadError) {
      return (
        '<div class="boot-screen">' +
        '<span class="boot-mark">' + ic('alert') + '</span>' +
        '<div class="boot-error">' + esc(state.loadError) + '</div>' +
        '<button class="btn-soft" data-act="retry-boot">' + ic('refresh') + '다시 시도</button>' +
        '</div>'
      );
    }
    return (
      '<div class="boot-screen">' +
      '<span class="boot-mark">' + ic('check-sq') + '</span>' +
      '<span>과외 숙제 관리를 불러오고 있어요…</span>' +
      '</div>'
    );
  }

  function loginHTML() {
    var err = state.loginError
      ? '<p class="login-error">' + ic('alert') + esc(state.loginError) + '</p>'
      : '';
    return (
      '<div class="login-page">' +
      '<div class="login-brand"><span class="brand-mark">' + ic('check-sq') + '</span><h1 class="brand-name">과외 숙제 관리</h1></div>' +
      '<section class="login-hero">' +
      '<h2 class="login-title">초대 코드를<br>입력해 주세요</h2>' +
      '<p class="login-sub">선생님·학생·학부모가 각자 받은 코드로 입장하면 자기 화면만 열려요. 회원가입은 없어요.</p>' +
      '</section>' +
      '<div class="card login-card">' +
      '<input class="code-input" id="login-code" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="예: MS-4821" value="' +
      esc(state.loginCode) +
      '" aria-label="초대 코드">' +
      err +
      '<button class="btn-primary full' + (state.loginBusy ? ' busy' : '') + '" data-act="login">' +
      ic('lock') + (state.loginBusy ? '확인 중…' : '입장하기') +
      '</button>' +
      '</div>' +
      '<div class="login-help">' +
      '<div class="help-row">' + ic('bell') +
      '<div><b>웹 푸시 알림</b><span>입장한 뒤 [알림 켜기]를 누르면 계획·인증·마감 알림을 폰으로 받아요.</span></div></div>' +
      '<div class="help-row">' + ic('phone') +
      '<div><b>홈 화면에 추가</b><span>아이폰은 공유 → 홈 화면에 추가, 안드로이드는 Chrome 메뉴 → 앱 설치. 홈 화면에서 연 앱에서 알림을 켜요.</span></div></div>' +
      '</div>' +
      '<p class="login-foot">코드를 잊었다면 선생님께 다시 받아 주세요.<br>처음 배포한 날에는 선생님 코드로 먼저 입장해 학생 초대 코드를 확인하세요.</p>' +
      '</div>'
    );
  }

  function doLogin() {
    if (state.loginBusy) return;
    var code = String(state.loginCode || '').trim();
    if (!code) {
      state.loginError = '초대 코드를 입력해 주세요.';
      state.focusLogin = true;
      render();
      return;
    }
    state.loginBusy = true;
    state.loginError = '';
    render();

    api('/api/auth/login', { method: 'POST', body: { code: code } })
      .then(function (res) {
        state.token = res.token;
        try {
          localStorage.setItem(TOKEN_KEY, res.token);
        } catch (e) {}
        state.loginCode = '';
        state.loginBusy = false;
        applyMe(res);
        state.loading = true;
        render();
        return loadData().then(function () {
          state.loading = false;
          state.fingerprint = JSON.stringify([state.data, state.check]);
          render();
          refreshPushState().then(function () {
            syncPushSilently();
          });
        });
      })
      .catch(function (err) {
        state.loginBusy = false;
        state.loginError = err.message || '입장하지 못했어요.';
        state.focusLogin = true;
        render();
      });
  }

  /* ================= render: shell ================= */
  function roleLabel() {
    if (state.role === 'teacher') return '선생님';
    if (state.role === 'student') return '학생';
    return '학부모';
  }

  function topbarHTML() {
    var d = state.data;
    var who = '';
    if (state.role === 'teacher') {
      who = '<span class="who-chip role">선생님</span><span class="who-chip"><b>학생 ' + (d ? d.students.length : 0) + '명</b></span>';
    } else if (state.role === 'student') {
      who = '<span class="who-chip role">학생</span><span class="who-chip"><b>' + esc(d.student.name) + '</b></span>';
    } else if (state.role === 'parent') {
      who =
        '<span class="who-chip role">학부모</span><span class="who-chip"><b>' +
        esc(d.student.name) + '</b> 보기 전용</span>';
    }
    var todayTxt = d && d.today ? monthDayStr(d.today) + ' ' + DAYS_FULL[(function () {
      var a = d.today;
      var p = parseDateStr(a);
      var dow = (new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay() + 6) % 7;
      return dow;
    })()] : '';

    var pushChip = '';
    if (state.role !== 'parent') {
      var cls = state.pushSubscribed ? 'on' : 'off';
      var label = state.pushBusy ? '연결 중…' : state.pushSubscribed ? '알림 켜짐' : '알림 켜기';
      pushChip =
        '<button class="push-chip ' + cls + '" data-act="push-tap" aria-label="웹 푸시 알림 설정">' +
        ic(state.pushSubscribed ? 'bell' : 'bell') + '<span>' + label + '</span></button>';
    }

    return (
      '<header class="topbar">' +
      '<div class="topbar-row">' +
      '<div class="brand"><span class="brand-mark">' + ic('check-sq') + '</span><h1 class="brand-name">과외 숙제 관리</h1></div>' +
      '<div class="top-actions">' + pushChip +
      '<button class="icon-btn" data-act="open-logout" aria-label="나가기">' + ic('logout') + '</button>' +
      '</div></div>' +
      '<div class="who-line">' + who + '<span class="who-today">' + esc(todayTxt) + '</span></div>' +
      '</header>'
    );
  }

  function tabbarHTML() {
    if (state.role === 'parent') return '';
    var defs =
      state.role === 'student'
        ? [
            { icon: 'cal', label: '숙제 나누기' },
            { icon: 'check-sq', label: '오늘 숙제' },
            { icon: 'grid', label: '내 기록' }
          ]
        : [
            { icon: 'board', label: '오늘 현황판' },
            { icon: 'pen', label: '출제 · 확인' }
          ];
    var unread = 0;
    if (state.role === 'teacher' && state.data) unread = state.data.unreadCount || 0;

    var html = '<nav class="tabbar" aria-label="탭">';
    defs.forEach(function (d, i) {
      var on = state.tab === i;
      var badge = state.role === 'teacher' && i === 0 && unread > 0 ? '<span class="tab-badge">' + unread + '</span>' : '';
      html +=
        '<button class="tabbtn' + (on ? ' on' : '') + '" data-act="tab" data-i="' + i + '" ' + (on ? 'aria-current="page"' : '') + '>' +
        '<span class="tabico">' + ic(d.icon) + badge + '</span><span>' + d.label + '</span></button>';
    });
    html += '</nav>';
    return html;
  }

  function installBannersHTML() {
    var out = '';
    // 아이폰: 홈 화면에 추가 안내
    if (state.isIOS && !state.standalone && !state.iosDismissed) {
      out +=
        '<div class="ios-banner" role="note">' +
        '<span class="banner-ic">' + ic('share') + '</span>' +
        '<div class="banner-body"><span class="banner-label">아이폰 · 홈 화면에 추가 안내</span>' +
        '<p class="banner-text">Safari <b>공유 버튼</b> → <b>홈 화면에 추가</b>를 누른 뒤, 홈 화면의 앱에서 <b>[알림 켜기]</b>를 누르면 푸시 알림을 받을 수 있어요.</p></div>' +
        '<button class="banner-x" data-act="dismiss-ios" aria-label="안내 닫기">' + ic('x') + '</button>' +
        '</div>';
    }
    // 안드로이드/크롬: 앱 설치 안내
    if (state.installPrompt && !state.standalone && !state.installDismissed) {
      out +=
        '<div class="ios-banner" role="note">' +
        '<span class="banner-ic">' + ic('phone') + '</span>' +
        '<div class="banner-body"><span class="banner-label">홈 화면에 추가</span>' +
        '<p class="banner-text">홈 화면에 추가하면 앱처럼 열리고, 알림을 받기 쉬워요.</p></div>' +
        '<button class="btn-sage" data-act="install-app">' + ic('plus') + '설치</button>' +
        '<button class="banner-x" data-act="dismiss-install" aria-label="안내 닫기">' + ic('x') + '</button>' +
        '</div>';
    }
    if (out) return '<div class="banners">' + out + '</div>';
    return '';
  }

  /* ================= render: shared bits ================= */
  function thumbHTML(sub, opts) {
    opts = opts || {};
    var inner;
    if (sub.thumbUrl) {
      inner = '<img class="ph-img" src="' + esc(sub.thumbUrl) + '" alt="' + esc(opts.alt || '인증 사진') + '">';
    } else if (sub.kind === 'video' && sub.fullUrl) {
      inner = '<video class="ph-vid" src="' + esc(sub.fullUrl) + '" muted playsinline preload="metadata"></video>';
    } else {
      inner = '<div class="sample-art ' + (sub.kind === 'video' ? 'video' : 'photo') + '"></div>';
    }
    if (sub.kind === 'video') inner += '<span class="play-badge">' + ic('play') + '</span>';
    return inner;
  }

  function weekGridHTML(cells, today) {
    return (
      '<div class="week-grid">' +
      cells
        .map(function (c) {
          var label =
            c.state === 'done' ? '완료' : c.state === 'partial' ? '진행' : c.state === 'miss' ? '미제출' : c.state === 'todo' ? '예정' : '';
          var mark = c.state === 'done' ? ic('check') : c.state === 'partial' ? c.subCount + '/' + c.count : '';
          return (
            '<div class="day-cell ' + c.state + (c.date === today ? ' today' : '') + '">' +
            '<span class="dc-day">' + DAYS[c.dow] + '<i>' + parseDateStr(c.date).d + '</i></span>' +
            '<span class="dc-mark" aria-label="' + DAYS_FULL[c.dow] + ' ' + (label || '계획 없음') + '">' + mark + '</span>' +
            '<span class="dc-label">' + label + '</span>' +
            '</div>'
          );
        })
        .join('') +
      '</div>'
    );
  }

  function histRowHTML(r, today) {
    var tag = r.confirmed ? '<span class="tag tag-sage">확인 완료</span>' : '<span class="tag tag-peach">확인 중</span>';
    return (
      '<article class="hist-row' + (r.confirmed ? '' : ' pending') + '">' +
      '<button class="thumb-btn" data-act="open-media" data-id="' + r.submissionId + '" aria-label="' + esc(r.title) + ' 인증 크게 보기">' +
      '<span class="thumb xs">' + thumbHTML(r, { alt: r.title }) + '</span></button>' +
      '<div class="hist-body">' +
      '<div class="hist-top"><h4 class="hist-title">' + esc(r.title) + '</h4>' + tag + '</div>' +
      '<p class="hist-meta">' + histDateLabel(r.createdAt) + ' · ' + (r.kind === 'video' ? '영상' : '사진') + '</p>' +
      (r.feedback ? '<p class="hist-fb">“' + esc(r.feedback) + '”</p>' : '') +
      '</div>' +
      '</article>'
    );
  }

  /* ================= render: student ================= */
  function studentBannersHTML() {
    var list = (state.data.notifications || [])
      .filter(function (n) {
        return !n.read && (n.type === 'missed' || n.type === 'recommend' || n.type === 'confirm');
      })
      .slice(0, 3);
    if (!list.length) return '';
    var html = '<div class="banners">';
    list.forEach(function (n) {
      var meta;
      if (n.type === 'missed') meta = { cls: 'miss', icon: 'clock', label: '마감 알림' };
      else if (n.type === 'recommend')
        meta = { cls: 'rec', icon: 'bell', label: '쌤의 숙제 권고' + (n.tone && TONES[n.tone] ? ' · ' + TONES[n.tone].label : '') };
      else meta = { cls: 'conf', icon: 'check-c', label: '쌤 확인' };
      html +=
        '<div class="banner ' + meta.cls + '">' +
        '<span class="banner-ic">' + ic(meta.icon) + '</span>' +
        '<div class="banner-body"><span class="banner-label">' + esc(meta.label) + '</span><p class="banner-text">' + esc(n.text) + '</p></div>' +
        '<button class="banner-x" data-act="dismiss-notif" data-id="' + esc(n.id) + '" aria-label="알림 확인하고 닫기">' + ic('check') + '</button>' +
        '</div>';
    });
    html += '</div>';
    return html;
  }

  function itemCardHTML(it, selected, placement) {
    var days = [];
    placement.forEach(function (d) {
      if (d.itemIds.indexOf(it.id) >= 0) days.push(DAYS[d.dow]);
    });
    var shortMethod = it.method === 'video' ? '영상' : '사진';
    var meta = shortMethod + ' · ' + (days.length ? days.join('·') + '에 담음' : '아직 안 담았어요');
    return (
      '<button class="item-card' + (selected ? ' sel' : '') + '" data-act="pick-item" data-id="' + it.id + '" aria-pressed="' + selected + '">' +
      '<span class="item-ic">' + ic(it.method === 'video' ? 'vid' : 'cam') + '</span>' +
      '<span class="item-body"><span class="item-title">' + esc(it.title) + '</span><span class="item-meta">' + esc(meta) + '</span></span>' +
      '<span class="item-check" aria-hidden="true">' + ic('check') + '</span>' +
      '</button>'
    );
  }

  function dayRowHTML(day, selItem) {
    var itemsById = {};
    state.data.items.forEach(function (it) {
      itemsById[it.id] = it;
    });
    var isToday = day.isToday;
    var hasSel = !!selItem && day.itemIds.indexOf(selItem.id) >= 0;
    var canDrop = !!selItem && !day.isPast && !hasSel;
    var chips = day.itemIds
      .map(function (id) {
        var it = itemsById[id];
        if (!it) return '';
        return (
          '<span class="chip" role="button" tabindex="0" data-act="remove-chip" data-date="' + day.date + '" data-item="' + id + '" title="' + esc(it.title) + ' 빼기">' +
          esc(it.title) + ic('x') + '</span>'
        );
      })
      .join('');
    var empty = '';
    if (!chips && !canDrop) {
      empty = '<span class="day-empty">' + (isToday ? '오늘은 아직 비어 있어요' : '비어 있어요') + '</span>';
    }
    var addHint = canDrop ? '<span class="add-hint">' + ic('plus') + '여기에 담기</span>' : '';
    return (
      '<li class="day-row' + (isToday ? ' today' : '') + (canDrop ? ' ready' : '') + '">' +
      '<div class="day-drop" role="button" tabindex="0" data-act="day-tap" data-date="' + day.date + '" aria-label="' + DAYS_FULL[day.dow] + '에 숙제 담기">' +
      '<span class="day-badge"><b>' + DAYS[day.dow] + '</b><i>' + (isToday ? '오늘' : shortDateStr(day.date)) + '</i></span>' +
      '<span class="day-chips">' + chips + empty + addHint + '</span>' +
      '</div>' +
      '<label class="due-pill' + (day.isPast ? ' disabled' : '') + '" title="마감 시간">' + ic('clock') +
      '<input type="time" value="' + day.due + '" data-due-date="' + day.date + '" ' + (day.isPast ? 'disabled' : '') +
      ' aria-label="' + DAYS_FULL[day.dow] + ' 마감 시간">' +
      '</label>' +
      '</li>'
    );
  }

  function studentPlanView() {
    var d = state.data;
    var st = d.student;
    var items = d.items;
    var planDays = d.plan.days;
    var selItem = null;
    items.forEach(function (it) {
      if (it.id === state.selItem) selItem = it;
    });
    if (!selItem) state.selItem = null;
    var planAt = d.plan.sentAt;

    var html =
      '<section class="page-head">' +
      '<h2 class="page-title">이번 주 숙제를<br>나눠 볼까요?</h2>' +
      '<p class="page-sub">' + weekRangeLabel(d.weekStart) + ' · ' + esc(st.name) + ' 계획</p>' +
      '</section>';

    html +=
      '<section class="card tray">' +
      '<div class="tray-head">' +
      '<div><h3 class="sec-title">선생님이 낸 숙제</h3>' +
      '<p class="sec-sub">' +
      (selItem ? '‘' + esc(selItem.title) + '’을 골랐어요. 담을 요일을 눌러 주세요.' : '하나를 고른 뒤 요일을 누르면 담겨요.') +
      '</p></div>' +
      '<button class="btn-sage split" data-act="auto-split">' + ic('spark') + '자동 균등 분배</button>' +
      '</div>' +
      (items.length
        ? '<div class="item-grid">' +
          items
            .map(function (it) {
              return itemCardHTML(it, !!(selItem && selItem.id === it.id), planDays);
            })
            .join('') +
          '</div>'
        : '<p class="empty-quiet" style="margin-top:10px">아직 선생님이 낸 숙제가 없어요. 선생님 화면의 ‘출제 · 확인’에서 숙제를 내주세요.</p>') +
      '</section>';

    html +=
      '<section class="card plan">' +
      '<div class="plan-head"><h3 class="sec-title">요일별 계획</h3>' +
      '<p class="sec-sub">요일에 담긴 숙제를 누르면 그날에서 빠져요. 오른쪽 시계로 마감 시간을 정해요.</p>' +
      '<p class="plan-status">' + ic('send') +
      (planAt ? '마지막으로 보낸 때 ' + fmtClock(planAt) + ' · 고치면 다시 보낼 수 있어요' : '아직 선생님께 계획을 보내지 않았어요') +
      '</p></div>' +
      '<ol class="day-list">' +
      planDays
        .map(function (day) {
          return dayRowHTML(day, selItem);
        })
        .join('') +
      '</ol>' +
      '</section>';

    html +=
      '<div class="cta-dock">' +
      '<button class="btn-primary full" data-act="send-plan">' + ic('send') + '선생님께 계획 보내기</button>' +
      '</div>';
    return html;
  }

  function draftPreviewHTML(it, draft) {
    var preview;
    if (draft.previewUrl) {
      if (draft.kind === 'video') {
        preview =
          '<video class="ph-vid" src="' + esc(draft.previewUrl) + '" muted playsinline preload="metadata"></video>' +
          '<span class="play-badge">' + ic('play') + '</span>';
      } else {
        preview = '<img class="ph-img" src="' + esc(draft.previewUrl) + '" alt="고른 인증 미리보기">';
      }
    } else {
      preview = '<div class="sample-art ' + (draft.kind === 'video' ? 'video' : 'photo') + '"></div>';
    }
    var accept = it.method === 'video' ? 'video/*' : 'image/*';
    return (
      '<div class="preview">' +
      '<div class="preview-frame">' + preview + '</div>' +
      '<div class="preview-bar">' +
      '<span class="preview-name">' + esc(draft.name || '고른 파일') + '</span>' +
      '<span class="preview-actions">' +
      '<label class="mini-btn">' + ic(it.method === 'video' ? 'vid' : 'cam') + '다시 고르기<input class="vh" type="file" accept="' + accept + '" data-file-item="' + it.id + '"></label>' +
      '<button class="mini-btn" data-act="clear-draft" data-item="' + it.id + '">' + ic('x') + '빼기</button>' +
      '</span>' +
      '</div>' +
      '</div>' +
      '<button class="btn-primary full' + (draft.busy ? ' busy' : '') + '" data-act="submit-sub" data-item="' + it.id + '">' +
      ic('send') + (draft.busy ? '올리는 중…' : '선생님께 인증 보내기') + '</button>'
    );
  }

  function uploadZoneHTML(it) {
    var v = it.method === 'video';
    var accept = v ? 'video/*' : 'image/*';
    return (
      '<div class="upload-zone">' +
      '<label class="upload-pick">' +
      '<input class="vh" type="file" accept="' + accept + '" data-file-item="' + it.id + '">' +
      '<span class="upload-ic">' + ic(v ? 'vid' : 'cam') + '</span>' +
      '<span class="upload-text"><b>' + (v ? '영상 올리기' : '사진 올리기') + '</b><i>' +
      (v ? '탭해서 앨범·카메라에서 영상 고르기 (짧게 10~20초)' : '탭해서 앨범·카메라에서 사진 고르기') +
      '</i></span>' +
      '</label>' +
      '</div>'
    );
  }

  function todayCardHTML(it, past) {
    var sub = it.sub;
    var rev = it.review;
    if (sub) {
      var confirmed = !!(rev && rev.reviewedAt);
      var html =
        '<article class="card hw-card is-done ' + (confirmed ? 'is-confirmed' : 'is-pending') + '">' +
        '<div class="hw-done-row">' +
        '<button class="thumb-btn" data-act="open-media" data-id="' + sub.id + '" aria-label="' + esc(it.title) + ' 인증 크게 보기">' +
        '<span class="thumb sm">' + thumbHTML(sub, { alt: it.title + ' 인증' }) + '</span></button>' +
        '<div class="hw-done-info">' +
        '<h3 class="hw-title">' + esc(it.title) + '</h3>' +
        '<p class="hw-meta">' + methodLabel(it.method) + ' · ' + fmtClock(sub.createdAt) + ' 보냄</p>' +
        '</div>' +
        '<span class="tag ' + (confirmed ? 'tag-sage' : 'tag-peach') + '">' + (confirmed ? '확인 완료' : '확인 중') + '</span>' +
        '</div>';
      if (confirmed) {
        html += rev.feedback
          ? '<blockquote class="fb-quote"><span class="fb-label">쌤 한마디</span>' + esc(rev.feedback) + '</blockquote>'
          : '<p class="wait-line">' + ic('check-c') + '선생님이 인증을 확인했어요.</p>';
      } else {
        html +=
          '<p class="wait-line">' + ic('clock') + '선생님이 확인하면 여기에 한 줄 피드백이 남아요.</p>' +
          '<button class="mini-btn" data-act="clear-sub" data-id="' + sub.id + '">' + ic('undo') + '다시 올리기</button>';
      }
      html += '</article>';
      return html;
    }
    var draft = state.drafts[it.id];
    return (
      '<article class="card hw-card">' +
      '<div class="hw-head">' +
      '<div><h3 class="hw-title">' + esc(it.title) + '</h3>' +
      '<p class="hw-meta">' + methodLabel(it.method) + (it.note ? ' · ' + esc(it.note) : '') + '</p></div>' +
      '<span class="tag ' + (past ? 'tag-miss' : 'tag-peach') + '">' + (past ? '마감 지남' : '인증 전') + '</span>' +
      '</div>' +
      (draft ? draftPreviewHTML(it, draft) : uploadZoneHTML(it)) +
      '</article>'
    );
  }

  function studentTodayView() {
    var d = state.data;
    var td = d.todayData;
    var items = td.items;
    var due = td.due;
    var past = td.past;
    var subCount = items.filter(function (it) {
      return !!it.sub;
    }).length;
    var pct = items.length ? Math.round((subCount / items.length) * 100) : 0;
    var allDone = items.length > 0 && subCount === items.length;
    var dow = (function () {
      var p = parseDateStr(td.date);
      return (new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay() + 6) % 7;
    })();

    var html =
      '<section class="page-head">' +
      '<h2 class="page-title">오늘의 숙제</h2>' +
      '<p class="page-sub">' + dateWithDay(td.date, dow) + ' · ' + esc(d.student.name) + '</p>' +
      '</section>';

    if (!items.length) {
      html +=
        '<div class="card empty-today">' +
        '<div class="empty-art"><svg viewBox="0 0 72 72" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="14" y="14" width="44" height="44" rx="12"/><path d="M26 37l7 7 14-15"/></svg></div>' +
        '<h3>오늘은 계획된 숙제가 없어요</h3>' +
        '<p>오늘 할 숙제는 ‘숙제 나누기’에서 담을 수 있어요.</p>' +
        '<button class="btn-soft" data-act="go-tab" data-i="0">숙제 나누러 가기</button>' +
        '</div>';
      return html;
    }

    var countTxt;
    if (allDone) countTxt = '오늘 숙제를 모두 인증했어요';
    else if (past) countTxt = '마감이 지났어요';
    else {
      var p = due.split(':');
      var t = new Date();
      t.setHours(Number(p[0]), Number(p[1]), 0, 0);
      var diff = t.getTime() - Date.now();
      var hrs = Math.floor(diff / 3600000);
      var mins = Math.max(1, Math.round((diff % 3600000) / 60000));
      countTxt = hrs >= 1 ? '마감까지 ' + hrs + '시간 ' + mins + '분 남았어요' : '마감까지 ' + mins + '분 남았어요';
    }

    html +=
      '<div class="due-strip' + (allDone ? ' is-all-done' : past ? ' is-past' : '') + '">' +
      '<div class="due-info">' + ic('clock') + '<span>오늘 마감 <b>' + hmToLabel(due) + '</b></span></div>' +
      '<div class="due-count" data-countdown>' + countTxt + '</div>' +
      '<div class="due-bar"><div class="due-track"><span class="due-fill" style="width:' + pct + '%"></span></div>' +
      '<span class="due-progress">' + items.length + '개 중 ' + subCount + '개 인증</span></div>' +
      '</div>';

    html +=
      '<div class="today-list">' +
      items
        .map(function (it) {
          return todayCardHTML(it, past);
        })
        .join('') +
      '</div>';
    html +=
      '<p class="soft-note">' + ic('cam') +
      '<span>사진은 필기·단어장, 영상은 발음·섀도잉처럼 소리가 필요한 숙제에 잘 맞아요. 사진은 자동으로 용량을 줄여 올리고, 영상은 10~20초로 짧게 올려 주세요.</span></p>';
    return html;
  }

  function studentRecordView() {
    var d = state.data;
    var rec = d.records;
    var html =
      '<section class="page-head">' +
      '<h2 class="page-title">이번 주의 기록</h2>' +
      '<p class="page-sub">' + weekRangeLabel(d.weekStart) + ' · ' + esc(d.student.name) + '</p>' +
      '</section>';

    html +=
      '<section class="card week-board">' +
      '<h3 class="sec-title" style="margin-bottom:12px">' + ic('grid') + '이번 주 달성</h3>' +
      weekGridHTML(rec.cells, d.today) +
      '<p class="week-note">그날 계획한 숙제를 모두 인증하면 초록으로 채워져요.</p></section>';

    html +=
      '<div class="stat-row">' +
      '<div class="stat"><b>' + rec.stats.subs + '</b><span>이번 주 인증</span></div>' +
      '<div class="stat"><b>' + rec.stats.confirmed + '</b><span>확인 완료</span></div>' +
      '<div class="stat"><b>' + rec.stats.fullDays + '</b><span>완료한 날</span></div>' +
      '</div>';

    html +=
      '<section class="history"><h3 class="sec-title">모은 인증</h3>' +
      (rec.history.length
        ? '<div class="hist-list">' +
          rec.history
            .map(function (r) {
              return histRowHTML(r, d.today);
            })
            .join('') +
          '</div>'
        : '<p class="empty-quiet">아직 모은 인증이 없어요. 첫 인증을 남겨 볼까요?</p>') +
      '</section>';
    return html;
  }

  /* ================= render: parent (read-only) ================= */
  function parentDayRowHTML(day) {
    var badge;
    if (day.state === 'done') badge = '<span class="badge b-done">완료</span>';
    else if (day.state === 'partial') badge = '<span class="badge b-wait">진행 중</span>';
    else if (day.state === 'miss') badge = '<span class="badge b-miss">미제출</span>';
    else if (day.state === 'todo') badge = '<span class="badge b-plan">예정</span>';
    else badge = '<span class="badge b-none">숙제 없음</span>';

    var body;
    if (day.items.length) {
      var items = day.items
        .map(function (it) {
          var cls, label;
          if (it.status === 'done') {
            cls = 'done';
            label = '확인 완료';
          } else if (it.status === 'wait') {
            cls = 'wait';
            label = '확인 중';
          } else if (it.status === 'miss') {
            cls = 'miss';
            label = '미제출';
          } else {
            cls = 'todo';
            label = '예정';
          }
          return (
            '<li class="pitem ' + cls + '"><span class="pdot" aria-hidden="true"></span><span class="pitem-t">' + esc(it.title) + '</span><em>' + label + '</em></li>'
          );
        })
        .join('');
      body =
        '<div class="prow-top"><span class="prow-due">' + ic('clock') + '마감 ' + hmToLabel(day.due) + '</span></div>' +
        '<ul class="pitem-list">' + items + '</ul>';
    } else {
      body = '<span class="prow-empty">계획된 숙제 없음</span>';
    }

    return (
      '<li class="prow' + (day.isToday ? ' today' : '') + '">' +
      '<div class="prow-day"><b>' + DAYS[day.dow] + '</b><i>' + shortDateStr(day.date) + '</i></div>' +
      '<div class="prow-main">' + body + '</div>' +
      badge +
      '</li>'
    );
  }

  function parentView() {
    var d = state.data;
    var s = d.summary;
    var html =
      '<section class="page-head">' +
      '<h2 class="page-title">' + esc(d.student.name) + ' 숙제 현황</h2>' +
      '<p class="page-sub">' + weekRangeLabel(d.weekStart) + ' · 학부모 화면 · 보기 전용</p>' +
      '</section>';

    html +=
      '<div class="parent-badge">' +
      '<span class="pb-ic">' + ic('lock') + '</span>' +
      '<div class="pb-body"><b>보기 전용 · 학부모 화면</b>' +
      '<span>이 코드로 입장하면 ' + esc(d.student.name) + ' 화면만 열려요. 숙제 수정과 권고 보내기는 선생님 화면에서 해요.</span></div>' +
      '</div>';

    html +=
      '<section class="card parent-sum">' +
      '<h3 class="sec-title">' + ic('board') + '이번 주 숙제 현황</h3>' +
      '<div class="stat-row">' +
      '<div class="stat pstat-done"><b>' + s.done + '</b><span>완료</span></div>' +
      '<div class="stat pstat-remain"><b>' + s.remain + '</b><span>남은 숙제</span></div>' +
      '<div class="stat pstat-miss"><b>' + s.miss + '</b><span>미제출</span></div>' +
      '</div>' +
      (s.total
        ? '<div class="due-bar"><div class="due-track"><span class="due-fill" style="width:' + s.pct + '%"></span></div><span class="due-progress">' + s.total + '개 중 ' + s.done + '개 제출</span></div>'
        : '') +
      '<div class="pgrid-h">요일별 달성</div>' +
      weekGridHTML(d.cells, d.today) +
      '<p class="week-note">' + (s.total ? '그날 계획한 숙제를 모두 제출하면 초록으로 채워져요.' : '이번 주 계획된 숙제가 아직 없어요.') + '</p>' +
      '</section>';

    html +=
      '<section class="card parent-days">' +
      '<h3 class="sec-title">' + ic('cal') + '요일별 계획 · 달성</h3>' +
      '<p class="sec-sub">아이가 정한 마감 시간과 제출 여부예요.</p>' +
      '<ol class="ptable">' +
      d.days
        .map(function (day) {
          return parentDayRowHTML(day);
        })
        .join('') +
      '</ol></section>';

    html +=
      '<section class="history"><h3 class="sec-title">최근 인증 · 선생님 피드백</h3>' +
      (d.history.length
        ? '<div class="hist-list">' +
          d.history
            .map(function (r) {
              return histRowHTML(r, d.today);
            })
            .join('') +
          '</div>'
        : '<p class="empty-quiet">아직 올라온 인증이 없어요.</p>') +
      '</section>';

    html +=
      '<p class="soft-note">' + ic('lock') +
      '<span>학부모 화면은 보기 전용이에요. 숙제 수정과 권고 보내기는 선생님 화면에서 해요.</span></p>';
    return html;
  }

  /* ================= render: teacher ================= */
  function notifRowHTML(n) {
    var unread = !n.read;
    var isMiss = n.type === 'missed';
    return (
      '<li class="notif-row' + (unread ? ' unread' : '') + (isMiss ? ' is-miss' : '') + '" data-act="dismiss-notif" data-id="' + esc(n.id) + '"' +
      (unread ? ' role="button" tabindex="0"' : '') + '>' +
      '<span class="notif-dot" aria-hidden="true"></span>' +
      '<div class="notif-body">' +
      '<p class="notif-text">' + esc(n.text) + '</p>' +
      '<p class="notif-meta">' + fmtRel(n.createdAt) + (n.studentName ? ' · ' + esc(n.studentName) : '') + '</p>' +
      '</div>' +
      (isMiss
        ? '<button class="btn-primary small" data-act="open-tone" data-student="' + n.studentId + '">' + ic('send') + '숙제 권고 보내기</button>'
        : '') +
      '</li>'
    );
  }

  function tStudentCardHTML(s) {
    var st = s.status;
    var mini = st.items
      .map(function (it) {
        var stateKey = 'before';
        var label = '인증 전';
        if (it.sub) {
          if (it.review) {
            stateKey = 'done';
            label = '확인 완료';
          } else {
            stateKey = 'wait';
            label = '확인 대기';
          }
        }
        return (
          '<li class="mini-item ' + stateKey + '"><span class="mini-dot"></span><span class="mini-title">' + esc(it.title) + '</span><em>' + label + '</em></li>'
        );
      })
      .join('');
    return (
      '<article class="card stu-card">' +
      '<div class="stu-card-head">' +
      '<div class="stu-id"><div class="stu-title"><h3 class="stu-name">' + esc(s.name) + '</h3>' +
      '<button class="rename-btn" data-act="open-rename" data-student="' + s.id + '" aria-label="' + esc(s.name) + ' 이름 수정">' + ic('pen') + '</button></div></div>' +
      '<span class="badge ' + st.cls + '">' + st.label + '</span>' +
      '</div>' +
      '<p class="stu-line">' +
      (st.itemCount ? '오늘 ' + st.itemCount + '건 · 마감 ' + hmToLabel(st.due) + ' · 인증 ' + st.subCount + '/' + st.itemCount : '오늘 계획된 숙제가 없어요') +
      '</p>' +
      (st.itemCount ? '<ul class="mini-list">' + mini + '</ul>' : '') +
      '<div class="stu-actions">' +
      (st.unsub > 0
        ? '<button class="btn-' + (st.past ? 'primary' : 'soft') + ' small" data-act="open-tone" data-student="' + s.id + '">' + ic('send') + '숙제 권고 보내기</button>'
        : '') +
      (st.pending > 0
        ? '<button class="btn-soft small" data-act="go-check">' + ic('check-c') + '인증 확인하기</button>'
        : '') +
      '</div>' +
      (s.recAt ? '<p class="stu-note">' + ic('check') + '오늘 ' + fmtClock(s.recAt) + '에 숙제 권고를 보냈어요</p>' : '') +
      '<div class="invite-box">' +
      '<div class="invite-head"><span>초대 코드 · 탭해서 복사</span>' +
      '<button class="link-btn" data-act="open-regen" data-student="' + s.id + '">' + ic('refresh') + '코드 재발급</button></div>' +
      '<div class="invite-row">' +
      '<button class="invite-chip" data-act="copy-code" data-student="' + s.id + '" data-kind="student" aria-label="' + esc(s.name) + ' 학생 초대 코드 ' + esc(s.studentCode) + ' 복사">' +
      '<span class="invite-txt"><span class="invite-kind">학생용 코드</span><span class="invite-code">' + esc(s.studentCode) + '</span></span>' + ic('copy') +
      '</button>' +
      '<button class="invite-chip parent" data-act="copy-code" data-student="' + s.id + '" data-kind="parent" aria-label="' + esc(s.name) + ' 학부모 초대 코드 ' + esc(s.parentCode) + ' 복사, 읽기 전용">' +
      '<span class="invite-txt"><span class="invite-kind">학부모용 코드</span><span class="invite-code">' + esc(s.parentCode) + '</span></span>' + ic('copy') +
      '</button>' +
      '</div>' +
      '</div>' +
      '</article>'
    );
  }

  function teacherBoardView() {
    var d = state.data;
    var notifs = d.notifications || [];
    var unread = d.unreadCount || 0;
    var counts = { done: 0, wait: 0, plan: 0, miss: 0 };
    d.students.forEach(function (s) {
      counts[s.status.key] = (counts[s.status.key] || 0) + 1;
    });

    var html =
      '<section class="page-head">' +
      '<h2 class="page-title">오늘 현황판</h2>' +
      '<p class="page-sub">' + esc(d.dateLabel) + ' · 지금 ' + esc(d.nowLabel) + '</p>' +
      '</section>';

    html +=
      '<div class="summary-row">' +
      '<span class="sum-pill s-done"><i></i>확인 완료 ' + counts.done + '</span>' +
      '<span class="sum-pill s-wait"><i></i>인증 대기 ' + counts.wait + '</span>' +
      '<span class="sum-pill s-plan"><i></i>계획 완료 ' + counts.plan + '</span>' +
      '<span class="sum-pill s-miss"><i></i>미제출 ' + counts.miss + '</span>' +
      '</div>';

    var cap = state.showAllNotifs ? notifs.length : 3;
    var shown = notifs.slice(0, cap);
    var hiddenCount = Math.max(0, notifs.length - shown.length);
    html +=
      '<section class="card notif-card">' +
      '<div class="notif-head"><h3 class="sec-title">' + ic('bell') + '알림' +
      (unread ? '<span class="count-badge">' + unread + '</span>' : '') + '</h3>' +
      (unread ? '<button class="link-btn" data-act="mark-all-read">모두 읽음</button>' : '') +
      '</div>' +
      '<ul class="notif-list">' +
      (notifs.length
        ? shown
            .map(function (n) {
              return notifRowHTML(n);
            })
            .join('')
        : '<li class="empty-quiet">아직 도착한 알림이 없어요.</li>') +
      '</ul>' +
      (notifs.length > 3
        ? '<div class="notif-more"><button class="link-btn" data-act="toggle-notifs">' +
          (state.showAllNotifs ? '알림 접기' : '지난 알림 더 보기 (' + hiddenCount + ')') +
          '</button></div>'
        : '') +
      '</section>';

    html +=
      '<div class="stu-head">' +
      '<h3 class="sec-title">' + ic('grid') + '학생 <span class="stu-count">' + d.students.length + '</span></h3>' +
      '<button class="btn-primary small" data-act="open-add-student">' + ic('plus') + '학생 추가</button>' +
      '</div>' +
      '<div class="stu-cards">' +
      d.students
        .map(function (s) {
          return tStudentCardHTML(s);
        })
        .join('') +
      '</div>';
    return html;
  }

  function pendingCheckRowHTML(p) {
    var when = p.isToday ? fmtClock(p.createdAt) : fmtDateShort(p.createdAt) + ' ' + fmtClock(p.createdAt);
    return (
      '<article class="card check-card">' +
      '<div class="check-head">' +
      '<button class="check-thumb-btn" data-act="open-media" data-id="' + p.id + '" aria-label="' + esc(p.item.title) + ' 인증 크게 보기">' +
      '<span class="thumb">' + thumbHTML(p, { alt: p.item.title + ' 인증' }) + '</span></button>' +
      '<div class="check-info">' +
      '<span class="check-who">' + esc(p.student.name) + '</span>' +
      '<h3 class="check-title">' + esc(p.item.title) + '</h3>' +
      '<p class="check-meta">' + when + ' 보냄 · ' + (p.kind === 'video' ? '영상' : '사진') + '</p>' +
      '</div>' +
      '</div>' +
      '<input class="text-input" type="text" maxlength="60" placeholder="한 줄 피드백 (선택) · 예: 스펠링이 깔끔해요!" data-fb-key="' + p.id + '" value="' +
      esc(state.feedback[p.id] || '') + '">' +
      '<button class="btn-primary full' + (state.busyAction ? ' busy' : '') + '" data-act="confirm-sub" data-id="' + p.id + '">' + ic('check') + '확인 완료</button>' +
      '</article>'
    );
  }

  function teacherCheckView() {
    var c = state.check;
    var today = c.today;
    var pendingList = c.pending;
    var doneList = c.done;

    var html =
      '<section class="page-head">' +
      '<h2 class="page-title">출제 &amp; 인증 확인</h2>' +
      '<p class="page-sub">올라온 인증을 확인하고, 이번 주 숙제를 내요.</p>' +
      '</section>';

    html +=
      '<section class="check-list">' +
      '<h3 class="sec-title">인증 확인 대기' + (pendingList.length ? '<span class="count-badge">' + pendingList.length + '</span>' : '') + '</h3>' +
      (pendingList.length
        ? '<div class="check-stack">' + pendingList.map(pendingCheckRowHTML).join('') + '</div>'
        : '<p class="card empty-quiet">지금은 확인할 인증이 없어요. 학생이 인증을 보내면 여기에 올라와요.</p>') +
      (doneList.length
        ? '<div class="done-list">' +
          doneList
            .slice(0, 8)
            .map(function (r) {
              return (
                '<div class="done-row"><span class="tag tag-sage">확인 완료</span><div><b>' + esc(r.student.name) + '</b> · ' + esc(r.item.title) +
                '<i> · ' + (r.date === today ? fmtClock(r.createdAt) : fmtDateShort(r.createdAt)) + '</i>' +
                (r.feedback ? '<span class="done-fb">“' + esc(r.feedback) + '”</span>' : '') +
                '</div></div>'
              );
            })
            .join('') +
          '</div>'
        : '') +
      '</section>';

    var ni = state.newItem;
    html +=
      '<section class="card form-card" style="margin-top:18px">' +
      '<h3 class="sec-title">' + ic('pen') + '새 숙제 내주기</h3>' +
      '<div class="field"><span class="field-label">학생</span>' +
      '<div class="seg" role="radiogroup" aria-label="학생 선택">' +
      c.itemsByStudent
        .map(function (s) {
          return (
            '<button role="radio" aria-checked="' + (ni.studentId === s.id) + '" class="' + (ni.studentId === s.id ? 'on' : '') +
            '" data-act="new-student" data-id="' + s.id + '">' + esc(s.name) + '</button>'
          );
        })
        .join('') +
      '</div></div>' +
      '<div class="field"><label class="field-label" for="new-title">숙제 항목</label>' +
      '<input class="text-input" id="new-title" type="text" maxlength="40" placeholder="예: 독해 3지문" value="' + esc(ni.title) + '" autocomplete="off"></div>' +
      '<div class="field"><span class="field-label">인증 방식</span>' +
      '<div class="seg" role="radiogroup" aria-label="인증 방식">' +
      '<button role="radio" aria-checked="' + (ni.method === 'photo') + '" class="' + (ni.method === 'photo' ? 'on' : '') + '" data-act="new-method" data-method="photo">사진</button>' +
      '<button role="radio" aria-checked="' + (ni.method === 'video') + '" class="' + (ni.method === 'video' ? 'on' : '') + '" data-act="new-method" data-method="video">영상</button>' +
      '</div></div>' +
      '<button class="btn-primary full" data-act="add-item">' + ic('plus') + '이번 주 숙제로 내주기</button>' +
      '</section>';

    html +=
      '<section class="items-admin"><h3 class="sec-title">이번 주 숙제 목록</h3>' +
      c.itemsByStudent
        .map(function (s) {
          var items = s.items;
          return (
            '<div class="admin-group">' +
            '<h4 class="admin-stu">' + esc(s.name) + ' <i>' + items.length + '개</i></h4>' +
            '<ul class="admin-list">' +
            (items.length
              ? items
                  .map(function (it) {
                    var ds = it.days.map(function (d) {
                      return DAYS[d];
                    });
                    return (
                      '<li class="admin-item"><div>' +
                      '<span class="admin-title">' + esc(it.title) + '</span>' +
                      '<span class="admin-meta">' + methodLabel(it.method) + (it.note ? ' · ' + esc(it.note) : '') + ' · ' +
                      (ds.length ? ds.join('·') + ' 배정' : '아직 안 나눠요') +
                      '</span>' +
                      '</div><button class="icon-btn" data-act="delete-item" data-id="' + it.id + '" aria-label="' + esc(it.title) + ' 숙제 지우기">' + ic('trash') + '</button></li>'
                    );
                  })
                  .join('')
              : '<li class="empty-quiet">아직 낸 숙제가 없어요.</li>') +
            '</ul>' +
            '</div>'
          );
        })
        .join('') +
      '</section>';
    return html;
  }

  /* ================= render: overlay sheets ================= */
  function sheetShellHTML(title, sub, bodyHTML) {
    return (
      '<div class="sheet-backdrop" data-act="close-sheet"></div>' +
      '<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title">' +
      '<div class="sheet-grip" aria-hidden="true"></div>' +
      '<h3 class="sheet-title" id="sheet-title">' + title + '</h3>' +
      '<p class="sheet-sub">' + sub + '</p>' +
      bodyHTML +
      '</div>'
    );
  }

  function findStudent(id) {
    if (!state.data || !state.data.students) return null;
    for (var i = 0; i < state.data.students.length; i++) {
      if (state.data.students[i].id === id) return state.data.students[i];
    }
    return null;
  }

  function findSubInfo(id) {
    var found = null;
    var d = state.data;
    if (state.role === 'student' && d) {
      (d.todayData.items || []).forEach(function (it) {
        if (it.sub && it.sub.id === id) {
          found = {
            id: it.sub.id,
            kind: it.sub.kind,
            title: it.title,
            createdAt: it.sub.createdAt,
            who: d.student.name,
            fullUrl: it.sub.fullUrl,
            thumbUrl: it.sub.thumbUrl,
            name: it.sub.name
          };
        }
      });
      if (!found) {
        (d.records.history || []).forEach(function (h) {
          if (h.submissionId === id) {
            found = {
              id: h.submissionId,
              kind: h.kind,
              title: h.title,
              createdAt: h.createdAt,
              who: d.student.name,
              fullUrl: h.fullUrl,
              thumbUrl: h.thumbUrl,
              name: ''
            };
          }
        });
      }
    } else if (state.role === 'parent' && d) {
      (d.history || []).forEach(function (h) {
        if (h.submissionId === id) {
          found = {
            id: h.submissionId,
            kind: h.kind,
            title: h.title,
            createdAt: h.createdAt,
            who: d.student.name,
            fullUrl: h.fullUrl,
            thumbUrl: h.thumbUrl,
            name: ''
          };
        }
      });
    } else if (state.role === 'teacher' && state.check) {
      ['pending', 'done'].forEach(function (key) {
        (state.check[key] || []).forEach(function (s) {
          if (s.id === id) {
            found = {
              id: s.id,
              kind: s.kind,
              title: s.item.title,
              createdAt: s.createdAt,
              who: s.student.name,
              fullUrl: s.fullUrl,
              thumbUrl: s.thumbUrl,
              name: s.originalName || ''
            };
          }
        });
      });
    }
    return found;
  }

  function renderOverlay() {
    var root = $('overlay');
    var sh = state.sheet;
    if (!sh) {
      root.innerHTML = '';
      document.body.classList.remove('sheet-open');
      return;
    }
    var inner = '';

    if (sh.type === 'tone') {
      var s = findStudent(sh.student) || { name: '' };
      var tones = '';
      Object.keys(TONES).forEach(function (k) {
        var v = TONES[k];
        tones +=
          '<button class="tone-opt' + (sh.tone === k ? ' on' : '') + '" role="radio" aria-checked="' + (sh.tone === k) + '" data-act="pick-tone" data-tone="' + k + '">' +
          '<span class="tone-radio" aria-hidden="true"></span>' +
          '<span class="tone-body"><b>' + v.label + '</b><span>“' + esc(v.msg) + '”</span></span>' +
          '</button>';
      });
      inner = sheetShellHTML(
        esc(s.name) + '에게 숙제 권고 보내기',
        '어떤 말투로 보낼까요? 보내면 학생 화면 배너와 폰 알림으로 바로 떠요.',
        '<div class="tone-list" role="radiogroup" aria-label="말투 선택">' + tones + '</div>' +
          '<div class="sheet-actions"><button class="btn-soft" data-act="close-sheet">취소</button>' +
          '<button class="btn-primary' + (state.busyAction ? ' busy' : '') + '" data-act="send-recommend">' + ic('send') + '이 말투로 보내기</button></div>'
      );
    } else if (sh.type === 'delete') {
      var info = sh.info || { title: '', studentName: '' };
      inner = sheetShellHTML(
        '숙제를 지울까요?',
        esc(info.studentName) + '의 ‘' + esc(info.title) + '’' + josa(info.title, '을', '를') + ' 이번 주 숙제에서 지워요. 요일에 담아 둔 것과 올라온 인증도 함께 사라져요.',
        '<div class="sheet-actions"><button class="btn-soft" data-act="close-sheet">취소</button>' +
          '<button class="btn-danger' + (state.busyAction ? ' busy' : '') + '" data-act="confirm-delete">' + ic('trash') + '지우기</button></div>'
      );
    } else if (sh.type === 'sendPlan') {
      var names = (sh.unplaced || [])
        .map(function (t) {
          return '‘' + esc(t) + '’';
        })
        .join(', ');
      inner = sheetShellHTML(
        '아직 못 담은 숙제가 ' + sh.unplaced.length + '개 있어요',
        names + ' — 이대로 보내면 이 숙제들은 이번 주 계획에 빠져요.',
        '<div class="sheet-actions"><button class="btn-soft" data-act="close-sheet">돌아가서 더 담기</button>' +
          '<button class="btn-primary' + (state.busyAction ? ' busy' : '') + '" data-act="confirm-send-plan">' + ic('send') + '이대로 보내기</button></div>'
      );
    } else if (sh.type === 'code') {
      inner = sheetShellHTML(
        '초대 코드를 복사해 주세요',
        '이 화면에서는 자동 복사가 막혀 있어요. 아래 글을 길게 눌러 전체를 선택한 뒤 복사해 주세요.',
        '<div class="code-box" id="code-box">' + esc(sh.text) + '</div>' +
          '<p class="code-hint">코드 <b>' + esc(sh.code) + '</b></p>' +
          '<div class="sheet-actions"><button class="btn-primary" data-act="close-sheet">닫기</button></div>'
      );
    } else if (sh.type === 'rename') {
      inner = sheetShellHTML(
        '학생 이름 바꾸기',
        '학생·학부모 화면에 이 이름이 보여요. 이름만 바꿀 수 있고, 초대 코드는 그대로 유지돼요.',
        '<label class="field-label" for="rename-input" style="margin-top:14px">학생 이름</label>' +
        '<input class="text-input" id="rename-input" type="text" maxlength="15" placeholder="예: 민서" value="' + esc(state.renameDraft) + '" autocomplete="off">' +
          '<p class="field-hint">1~15자 · 공백 없이 이름만</p>' +
          '<div class="sheet-actions"><button class="btn-soft" data-act="close-sheet">취소</button>' +
          '<button class="btn-primary' + (state.busyAction ? ' busy' : '') + '" data-act="confirm-rename">' + ic('check') + '저장</button></div>'
      );
    } else if (sh.type === 'addStudent') {
      inner = sheetShellHTML(
        '학생 추가',
        '이름만 적어 주시면 학생용·학부모용 초대 코드를 바로 만들어 드려요.',
        '<label class="field-label" for="add-student-input" style="margin-top:14px">학생 이름</label>' +
        '<input class="text-input" id="add-student-input" type="text" maxlength="15" placeholder="예: 하린" value="' + esc(state.addName) + '" autocomplete="off">' +
          '<p class="field-hint">1~15자 · 공백 없이 이름만</p>' +
          (state.addError ? '<p class="sheet-error" role="alert">' + ic('alert') + esc(state.addError) + '</p>' : '') +
          '<div class="sheet-actions"><button class="btn-soft" data-act="close-sheet">취소</button>' +
          '<button class="btn-primary' + (state.busyAction ? ' busy' : '') + '" data-act="confirm-add-student">' + ic('plus') + '코드 발급</button></div>'
      );
    } else if (sh.type === 'newCodes') {
      var ns = sh.student || { name: '', studentCode: '', parentCode: '' };
      inner = sheetShellHTML(
        '초대 코드가 발급됐어요',
        esc(ns.name) + ' 학생을 추가했어요. 학생용·학부모용 코드를 각각 복사해서 전해 주세요.',
        '<div class="issued-list">' +
          '<div class="issued-card student">' +
          '<div class="issued-top"><span class="issued-kind">학생용 초대 코드</span><span class="issued-for">' + esc(ns.name) + ' 학생 · 본인 화면</span></div>' +
          '<div class="issued-row"><span class="issued-code">' + esc(ns.studentCode) + '</span>' +
          '<button class="issued-copy" data-act="copy-issued" data-kind="student" data-name="' + esc(ns.name) + '" data-code="' + esc(ns.studentCode) + '" aria-label="' + esc(ns.name) + ' 학생 초대 코드 ' + esc(ns.studentCode) + ' 복사">' + ic('copy') + '복사</button></div>' +
          '</div>' +
          '<div class="issued-card parent">' +
          '<div class="issued-top"><span class="issued-kind">학부모용 초대 코드</span><span class="issued-for">' + esc(ns.name) + ' 학부모 · 보기 전용</span></div>' +
          '<div class="issued-row"><span class="issued-code">' + esc(ns.parentCode) + '</span>' +
          '<button class="issued-copy" data-act="copy-issued" data-kind="parent" data-name="' + esc(ns.name) + '" data-code="' + esc(ns.parentCode) + '" aria-label="' + esc(ns.name) + ' 학부모 초대 코드 ' + esc(ns.parentCode) + ' 복사">' + ic('copy') + '복사</button></div>' +
          '</div>' +
          '</div>' +
          '<div class="sheet-actions"><button class="btn-primary" data-act="close-sheet">확인</button></div>'
      );
    } else if (sh.type === 'regen') {
      var rs = findStudent(sh.student) || { name: '' };
      inner = sheetShellHTML(
        '초대 코드 재발급',
        esc(rs.name) + ' 학생의 어떤 코드를 새로 만들까요? 예전 코드는 바로 쓸 수 없게 돼요.',
        '<div style="margin-top:14px">' +
          '<button class="opt-btn" data-act="confirm-regen" data-kind="student">' + ic('refresh') +
          '<div><b>학생용 코드 재발급</b><span>지금 코드 ' + esc(rs.studentCode || '') + ' → 새 코드로 바뀌어요</span></div></button>' +
          '<button class="opt-btn" data-act="confirm-regen" data-kind="parent">' + ic('refresh') +
          '<div><b>학부모용 코드 재발급</b><span>지금 코드 ' + esc(rs.parentCode || '') + ' → 새 코드로 바뀌어요</span></div></button>' +
          '</div>' +
          '<div class="sheet-actions"><button class="btn-soft" data-act="close-sheet">취소</button></div>'
      );
    } else if (sh.type === 'media') {
      var sub = sh.sub;
      var mediaHtml = '';
      if (sub) {
        if (sub.kind === 'video') {
          mediaHtml = '<video controls playsinline preload="metadata" src="' + esc(sub.fullUrl) + '"></video>';
        } else {
          mediaHtml = '<img src="' + esc(sub.fullUrl) + '" alt="' + esc(sub.title) + ' 인증">';
        }
        inner = sheetShellHTML(
          esc(sub.title),
          esc(sub.who) + ' · ' + histDateLabel(sub.createdAt) + ' 보냄',
          '<div class="media-full">' + mediaHtml + '</div>' +
            (sub.name ? '<p class="media-meta">' + esc(sub.name) + '</p>' : '') +
            '<div class="sheet-actions"><button class="btn-primary" data-act="close-sheet">닫기</button></div>'
        );
      }
    } else if (sh.type === 'logout') {
      inner = sheetShellHTML(
        '나갈까요?',
        '다시 들어오려면 초대 코드를 입력하면 돼요. 이 폰의 웹 푸시 알림도 함께 꺼져요.',
        '<div class="sheet-actions"><button class="btn-soft" data-act="close-sheet">취소</button>' +
          '<button class="btn-danger" data-act="confirm-logout">' + ic('logout') + '나가기</button></div>'
      );
    } else if (sh.type === 'push') {
      var body = '';
      if (!state.pushSupported) {
        body =
          '<div class="sheet-note"><b>이 브라우저는 웹 푸시를 지원하지 않아요.</b><br>아이폰은 iOS 16.4 이상 Safari에서 <b>홈 화면에 추가</b>한 앱으로 열어 주세요. 안드로이드는 Chrome으로 열어 주세요.</div>' +
          '<div class="sheet-actions"><button class="btn-primary" data-act="close-sheet">확인</button></div>';
      } else if (state.isIOS && !state.standalone) {
        body =
          '<div class="sheet-note"><b>아이폰은 홈 화면 앱에서만 알림을 받을 수 있어요.</b><br>1. Safari 아래 <b>공유</b> 버튼을 누르기<br>2. <b>홈 화면에 추가</b> 누르기<br>3. 홈 화면의 ‘과외 숙제’ 앱을 열고 <b>[알림 켜기]</b> 누르기</div>' +
          '<div class="sheet-actions"><button class="btn-primary" data-act="close-sheet">확인</button></div>';
      } else if (state.pushPermission === 'denied') {
        body =
          '<div class="sheet-note"><b>브라우저에서 알림이 막혀 있어요.</b><br>주소창 옆 자물쇠(또는 브라우저 설정) → 사이트 설정 → <b>알림 허용</b>으로 바꾼 뒤 다시 [알림 켜기]를 눌러 주세요.</div>' +
          '<div class="sheet-actions"><button class="btn-primary" data-act="close-sheet">확인</button></div>';
      } else if (state.pushSubscribed) {
        body =
          '<div class="sheet-note">이 폰으로 알림을 받고 있어요. 계획·인증·마감 알림이 도착하면 잠금 화면과 알림창에 떠요.</div>' +
          '<div class="sheet-actions stack">' +
          '<button class="btn-primary" data-act="push-test">' + ic('bell') + '알림 테스트 보내기</button>' +
          '<button class="btn-soft" data-act="push-off">알림 끄기</button>' +
          '<button class="btn-ghost" data-act="close-sheet">닫기</button>' +
          '</div>';
      } else {
        body =
          '<div class="sheet-note">[알림 켜기]를 누르고 브라우저가 묻는 <b>알림 허용</b>을 눌러 주세요.</div>' +
          '<div class="sheet-actions stack">' +
          '<button class="btn-primary' + (state.pushBusy ? ' busy' : '') + '" data-act="push-subscribe">' + ic('bell') + '알림 켜기</button>' +
          '<button class="btn-ghost" data-act="close-sheet">닫기</button>' +
          '</div>';
      }
      inner = sheetShellHTML('웹 푸시 알림', '계획·인증·마감 소식을 이 폰으로 바로 받아요.', body);
    } else if (sh.type === 'install') {
      inner = sheetShellHTML(
        '홈 화면에 추가하는 방법',
        '홈 화면 앱으로 열면 알림을 받을 수 있고 앱처럼 전체 화면으로 열려요.',
        '<div class="sheet-note"><b>아이폰 (Safari)</b><br>공유 버튼 → <b>홈 화면에 추가</b> → 오른쪽 위 <b>추가</b></div>' +
          '<div class="sheet-note"><b>안드로이드 (Chrome)</b><br>오른쪽 위 ⋮ 메뉴 → <b>앱 설치</b> (또는 <b>홈 화면에 추가</b>)</div>' +
          '<div class="sheet-actions"><button class="btn-primary" data-act="close-sheet">확인</button></div>'
      );
    }

    root.innerHTML = inner;
    document.body.classList.add('sheet-open');

    if (sh.type === 'rename') {
      var ri = $('rename-input');
      if (ri) {
        try {
          ri.focus();
          ri.select();
        } catch (e) {}
      }
    }
    if (sh.type === 'addStudent') {
      var ai = $('add-student-input');
      if (ai) {
        try {
          ai.focus();
        } catch (e) {}
      }
    }
    if (sh.type === 'code') {
      var cb = $('code-box');
      if (cb) {
        cb.addEventListener('click', function () {
          try {
            var r = document.createRange();
            r.selectNodeContents(cb);
            var sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(r);
          } catch (e) {}
        });
      }
    }
  }

  /* ================= render: root ================= */
  function viewHTML() {
    if (state.role === 'student') {
      var stub = '';
      if (state.tab === 0) stub = studentPlanView();
      else if (state.tab === 1) stub = studentTodayView();
      else stub = studentRecordView();
      return studentBannersHTML() + stub;
    }
    if (state.role === 'parent') return parentView();
    return state.tab === 0 ? teacherBoardView() : teacherCheckView();
  }

  function render() {
    var app = $('app');
    if (!app) return;

    if (state.loading) {
      app.innerHTML = bootHTML();
      $('overlay').innerHTML = '';
      document.body.classList.remove('sheet-open');
      return;
    }
    if (!state.token || !state.role || !state.data) {
      app.innerHTML = loginHTML();
      $('overlay').innerHTML = '';
      document.body.classList.remove('sheet-open');
      if (state.focusLogin) {
        var el = $('login-code');
        if (el) {
          try {
            el.focus();
            el.setSelectionRange(el.value.length, el.value.length);
          } catch (e) {}
        }
        state.focusLogin = false;
      }
      return;
    }

    var mainCls = '';
    if (state.role === 'student' && state.tab === 0) mainCls = 'has-dock';
    if (state.role === 'parent') mainCls = 'no-tabs';
    app.innerHTML =
      topbarHTML() +
      '<main id="view"' + (mainCls ? ' class="' + mainCls + '"' : '') + '>' +
      installBannersHTML() +
      viewHTML() +
      '</main>' +
      tabbarHTML();
    renderOverlay();
  }

  /* ================= actions ================= */
  function copyText(text) {
    function legacy() {
      try {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-1000px';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, text.length);
        var ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return ok;
      } catch (e) {
        return false;
      }
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        var p = navigator.clipboard.writeText(text);
        if (p && p.then)
          return p.then(
            function () {
              return true;
            },
            function () {
              return legacy();
            }
          );
        return Promise.resolve(legacy());
      }
    } catch (e) {}
    return Promise.resolve(legacy());
  }

  function onCopyCode(studentId, kind) {
    var s = findStudent(studentId);
    if (!s) return;
    var isParent = kind === 'parent';
    var code = isParent ? s.parentCode : s.studentCode;
    var text = isParent
      ? '[과외 숙제 관리] ' + s.name + ' 학부모 초대 코드(읽기 전용): ' + code
      : '[과외 숙제 관리] ' + s.name + ' 학생 초대 코드: ' + code;
    copyText(text).then(function (ok) {
      if (ok) {
        showToast(s.name + (isParent ? ' 학부모용 코드 ' : ' 학생용 코드 ') + code + '을 복사했어요');
      } else {
        state.sheet = { type: 'code', text: text, code: code };
        render();
      }
    });
  }

  function onCopyIssued(kind, name, code) {
    var isParent = kind === 'parent';
    var text = isParent
      ? '[과외 숙제 관리] ' + name + ' 학부모 초대 코드(읽기 전용): ' + code
      : '[과외 숙제 관리] ' + name + ' 학생 초대 코드: ' + code;
    copyText(text).then(function (ok) {
      if (ok) {
        showToast(name + (isParent ? ' 학부모용 코드 ' : ' 학생용 코드 ') + code + '을 복사했어요');
      } else {
        state.sheet = { type: 'code', text: text, code: code };
        render();
      }
    });
  }

  function onAction(fn) {
    if (state.busyAction) return;
    state.busyAction = true;
    Promise.resolve()
      .then(fn)
      .catch(function (err) {
        if (err && err.code === 'UNPLACED') {
          state.sheet = { type: 'sendPlan', unplaced: err.data.unplaced || [] };
          render();
          return;
        }
        showToast((err && err.message) || '처리하지 못했어요.');
        render();
      })
      .then(function () {
        state.busyAction = false;
      });
  }

  function doLogout() {
    // 이 폰의 푸시 구독을 먼저 정리합니다.
    var endpoint = null;
    var chain = Promise.resolve();
    if (state.pushSupported) {
      chain = navigator.serviceWorker.ready
        .then(function (reg) {
          return reg.pushManager.getSubscription();
        })
        .then(function (sub) {
          if (!sub) return null;
          endpoint = sub.endpoint;
          return sub.unsubscribe().catch(function () {});
        })
        .catch(function () {});
    }
    chain
      .then(function () {
        if (endpoint) return api('/api/push/unsubscribe', { method: 'POST', body: { endpoint: endpoint } });
        return null;
      })
      .catch(function () {})
      .then(function () {
        return api('/api/auth/logout', { method: 'POST' }).catch(function () {});
      })
      .then(function () {
        clearSession();
        state.pushSubscribed = false;
        state.loginBusy = false;
        state.loginError = '';
        state.loading = false;
        showToast('나왔어요. 다시 들어오려면 초대 코드를 입력해 주세요.');
        render();
      });
  }

  function onDayTap(date) {
    var sel = state.selItem;
    if (sel == null) {
      showToast('먼저 담을 숙제를 위에서 골라 주세요.');
      return;
    }
    var d = state.data;
    var day = null;
    d.plan.days.forEach(function (x) {
      if (x.date === date) day = x;
    });
    if (!day) return;
    if (day.isPast) {
      showToast('지난 날에는 숙제를 담을 수 없어요.');
      return;
    }
    if (day.itemIds.indexOf(sel) >= 0) {
      showToast('이미 이 날에 담겨 있어요.');
      return;
    }
    onAction(function () {
      return api('/api/student/assign', { method: 'POST', body: { date: date, itemId: sel } }).then(refresh);
    });
  }

  function onRemoveChip(date, itemId) {
    var d = state.data;
    var day = null;
    d.plan.days.forEach(function (x) {
      if (x.date === date) day = x;
    });
    if (!day) return;
    if (day.isPast) {
      showToast('지난 날은 바꿀 수 없어요.');
      return;
    }
    if (day.submittedItemIds.indexOf(itemId) >= 0) {
      showToast('이미 인증을 보낸 날은 뺄 수 없어요.');
      return;
    }
    onAction(function () {
      return api('/api/student/assign/remove', { method: 'POST', body: { date: date, itemId: itemId } }).then(refresh);
    });
  }

  function onAutoSplit() {
    onAction(function () {
      return api('/api/student/auto-split', { method: 'POST' }).then(function () {
        return refresh().then(function () {
          showToast('이번 주에 골고루 담았어요. 마음에 드는 대로 고쳐 보세요.');
          var plan = document.querySelector('.plan');
          if (plan)
            setTimeout(function () {
              plan.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }, 80);
        });
      });
    });
  }

  function onSendPlan(force) {
    onAction(function () {
      return api('/api/student/send-plan', { method: 'POST', body: { force: !!force } })
        .then(function () {
          state.sheet = null;
          return refresh().then(function () {
            showToast('선생님께 계획을 보냈어요!');
          });
        })
        .catch(function (err) {
          if (err && err.code === 'UNPLACED') {
            state.sheet = { type: 'sendPlan', unplaced: err.data.unplaced || [] };
            render();
            return;
          }
          throw err;
        });
    });
  }

  /* ---------- 인증 파일 고르기 · 올리기 ---------- */
  function cleanupDraft(itemId) {
    var d = state.drafts[itemId];
    if (!d) return;
    try {
      if (d.previewUrl) URL.revokeObjectURL(d.previewUrl);
    } catch (e) {}
    delete state.drafts[itemId];
  }

  function compressImage(file, max, quality) {
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        try {
          var w = img.naturalWidth || img.width || 1;
          var h = img.naturalHeight || img.height || 1;
          var scale = Math.min(1, max / Math.max(w, h));
          var c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(w * scale));
          c.height = Math.max(1, Math.round(h * scale));
          var ctx = c.getContext('2d');
          ctx.drawImage(img, 0, 0, c.width, c.height);
          c.toBlob(
            function (blob) {
              URL.revokeObjectURL(url);
              resolve(blob || null);
            },
            'image/jpeg',
            quality
          );
        } catch (e) {
          URL.revokeObjectURL(url);
          resolve(null);
        }
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        resolve(null);
      };
      img.src = url;
    });
  }

  function videoThumb(videoUrl) {
    return new Promise(function (resolve) {
      var v = document.createElement('video');
      var done = false;
      function finish(blob) {
        if (done) return;
        done = true;
        resolve(blob || null);
      }
      v.muted = true;
      v.playsInline = true;
      v.preload = 'metadata';
      v.onloadeddata = function () {
        try {
          v.currentTime = Math.min(0.2, (v.duration || 1) / 3);
        } catch (e) {}
      };
      v.onseeked = function () {
        try {
          var max = 560;
          var w = v.videoWidth || 320;
          var h = v.videoHeight || 180;
          var scale = Math.min(1, max / Math.max(w, h));
          var c = document.createElement('canvas');
          c.width = Math.round(w * scale);
          c.height = Math.round(h * scale);
          c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
          c.toBlob(
            function (blob) {
              finish(blob);
            },
            'image/jpeg',
            0.72
          );
        } catch (e) {
          finish(null);
        }
      };
      v.onerror = function () {
        finish(null);
      };
      setTimeout(function () {
        finish(null);
      }, 3500);
      v.src = videoUrl;
    });
  }

  function onPickFile(itemId, file) {
    if (!file) return;
    var item = null;
    state.data.todayData.items.forEach(function (it) {
      if (it.id === itemId) item = it;
    });
    if (!item) return;
    var isVid = (file.type || '').indexOf('video/') === 0;
    var isImg = (file.type || '').indexOf('image/') === 0;
    if (item.method === 'photo' && !isImg) {
      showToast('사진 인증 숙제예요. 사진을 골라 주세요.');
      return;
    }
    if (item.method === 'video' && !isVid) {
      showToast('영상 인증 숙제예요. 영상을 골라 주세요.');
      return;
    }
    if (file.size > 60 * 1024 * 1024) {
      showToast('파일이 너무 커요. 60MB 이하로 올려 주세요.');
      return;
    }

    cleanupDraft(itemId);
    var draft = { kind: item.method, name: file.name || '고른 파일', busy: true, previewUrl: null, mainBlob: null, thumbBlob: null };
    state.drafts[itemId] = draft;
    showToast('인증 파일을 준비하고 있어요…');
    render();

    if (item.method === 'photo') {
      Promise.all([compressImage(file, 1600, 0.85), compressImage(file, 560, 0.72)]).then(function (arr) {
        var main = arr[0];
        var thumb = arr[1];
        if (!state.drafts[itemId]) return;
        if (main) {
          draft.mainBlob = main;
          draft.thumbBlob = thumb;
          draft.previewUrl = URL.createObjectURL(main);
        } else {
          // 압축에 실패하면 원본 그대로
          draft.mainBlob = file;
          draft.previewUrl = URL.createObjectURL(file);
        }
        draft.busy = false;
        hideToast();
        render();
      });
    } else {
      var previewUrl = URL.createObjectURL(file);
      draft.previewUrl = previewUrl;
      draft.mainBlob = file;
      videoThumb(previewUrl).then(function (thumbBlob) {
        if (!state.drafts[itemId]) {
          try {
            URL.revokeObjectURL(previewUrl);
          } catch (e) {}
          return;
        }
        draft.thumbBlob = thumbBlob;
        draft.busy = false;
        hideToast();
        render();
      });
    }
  }

  function onSubmitSub(itemId) {
    var draft = state.drafts[itemId];
    if (!draft || draft.busy || !draft.mainBlob) {
      showToast('인증 파일을 준비하고 있어요. 잠시만 기다려 주세요.');
      return;
    }
    if (state.busyAction) return;
    state.busyAction = true;
    draft.busy = true;
    render();

    var fd = new FormData();
    fd.append('itemId', String(itemId));
    fd.append('date', state.data.today);
    var fname = draft.kind === 'video' ? draft.name || 'certification-video.mp4' : 'certification-photo.jpg';
    fd.append('file', draft.mainBlob, fname);
    if (draft.thumbBlob) fd.append('thumb', draft.thumbBlob, 'thumb.jpg');

    api('/api/student/submissions', { method: 'POST', body: fd })
      .then(function () {
        cleanupDraft(itemId);
        state.busyAction = false;
        return refresh().then(function () {
          showToast('선생님께 인증을 보냈어요!');
        });
      })
      .catch(function (err) {
        state.busyAction = false;
        if (state.drafts[itemId]) state.drafts[itemId].busy = false;
        showToast(err.message || '인증을 보내지 못했어요.');
        render();
      });
  }

  function onClearSub(subId) {
    onAction(function () {
      return api('/api/student/submissions/' + subId, { method: 'DELETE' }).then(function () {
        return refresh().then(function () {
          showToast('인증을 뺐어요. 다시 올릴 수 있어요.');
        });
      });
    });
  }

  function onConfirmSub(subId) {
    if (state.busyAction) return;
    var fb = String(state.feedback[subId] || '').trim();
    onAction(function () {
      return api('/api/teacher/submissions/' + subId + '/confirm', { method: 'POST', body: { feedback: fb } }).then(function (r) {
        delete state.feedback[subId];
        return refresh().then(function () {
          showToast((r.studentName ? r.studentName + '에게 ' : '') + '확인 완료를 알렸어요');
        });
      });
    });
  }

  function onAddItem() {
    if (state.busyAction) return;
    var title = String(state.newItem.title || '').replace(/\s+/g, ' ').trim();
    if (!title) {
      showToast('숙제 항목 이름을 적어 주세요.');
      var inp = $('new-title');
      if (inp) inp.focus();
      return;
    }
    var studentId = state.newItem.studentId;
    var method = state.newItem.method;
    onAction(function () {
      return api('/api/teacher/items', { method: 'POST', body: { studentId: studentId, title: title, method: method } }).then(function () {
        state.newItem.title = '';
        return refresh().then(function () {
          showToast('‘' + title.slice(0, 40) + '’ 숙제를 냈어요');
        });
      });
    });
  }

  function onDeleteItem(itemId) {
    onAction(function () {
      return api('/api/teacher/items/' + itemId, { method: 'DELETE' }).then(function () {
        state.sheet = null;
        return refresh().then(function () {
          showToast('숙제를 지웠어요');
        });
      });
    });
  }

  function onSendRecommend() {
    var sh = state.sheet;
    if (!sh || sh.type !== 'tone') return;
    var tone = TONES[sh.tone] ? sh.tone : 'warm';
    var s = findStudent(sh.student);
    onAction(function () {
      return api('/api/teacher/students/' + sh.student + '/recommend', { method: 'POST', body: { tone: tone } }).then(function () {
        state.lastTone = tone;
        state.sheet = null;
        return refresh().then(function () {
          showToast((s ? s.name : '학생') + '에게 숙제 권고를 보냈어요');
        });
      });
    });
  }

  function onConfirmRename() {
    var sh = state.sheet;
    if (!sh || sh.type !== 'rename') return;
    var name = String(state.renameDraft || '').trim();
    if (!name) {
      showToast('이름을 한 글자 이상 적어 주세요.');
      return;
    }
    if (/\s/.test(name)) {
      showToast('이름에는 공백을 넣을 수 없어요.');
      return;
    }
    if (Array.from(name).length > 15) {
      showToast('이름은 15자까지 쓸 수 있어요.');
      return;
    }
    onAction(function () {
      return api('/api/teacher/students/' + sh.student + '/rename', { method: 'POST', body: { name: name } }).then(function () {
        state.sheet = null;
        return refresh().then(function () {
          showToast('학생 이름을 ‘' + name + '’로 저장했어요');
        });
      });
    });
  }

  /* 이름만 입력 → POST /api/teacher/students → 학생·학부모 코드를 결과 시트에 바로 표시 */
  function onConfirmAddStudent() {
    var sh = state.sheet;
    if (!sh || sh.type !== 'addStudent' || state.busyAction) return;
    var name = String(state.addName || '').trim();
    var err = '';
    if (!name) err = '이름을 한 글자 이상 적어 주세요.';
    else if (/\s/.test(name)) err = '이름에는 공백을 넣을 수 없어요.';
    else if (Array.from(name).length > 15) err = '이름은 15자까지 쓸 수 있어요.';
    if (err) {
      state.addError = err;
      render();
      return;
    }
    state.addError = '';
    onAction(function () {
      return api('/api/teacher/students', { method: 'POST', body: { name: name } }).then(function (r) {
        state.addName = '';
        state.sheet = { type: 'newCodes', student: r.student };
        // 결과 시트가 이미 코드를 크게 보여 주므로 토스트는 띄우지 않아요 (시트 위에 겹치지 않게).
        return refresh();
      });
    });
  }

  function onConfirmRegen(kind) {
    var sh = state.sheet;
    if (!sh || sh.type !== 'regen') return;
    var s = findStudent(sh.student);
    onAction(function () {
      return api('/api/teacher/students/' + sh.student + '/regenerate-code', { method: 'POST', body: { kind: kind } }).then(function (r) {
        state.sheet = null;
        return refresh().then(function () {
          showToast((s ? s.name : '학생') + (r.kind === 'parent' ? ' 학부모용 코드' : ' 학생용 코드') + '를 ' + r.code + '(으)로 새로 만들었어요');
        });
      });
    });
  }

  /* ================= events ================= */
  function onClick(e) {
    var el = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!el) return;
    var act = el.dataset.act;
    switch (act) {
      case 'login':
        doLogin();
        break;
      case 'retry-boot':
        state.loadError = '';
        state.loading = true;
        render();
        boot();
        break;
      case 'tab': {
        var i = Number(el.dataset.i);
        if (state.tab !== i) {
          state.tab = i;
          state.sheet = null;
          render();
          window.scrollTo(0, 0);
        }
        break;
      }
      case 'go-tab':
        state.tab = Number(el.dataset.i);
        state.sheet = null;
        render();
        window.scrollTo(0, 0);
        break;
      case 'go-check':
        state.tab = 1;
        state.sheet = null;
        render();
        window.scrollTo(0, 0);
        break;
      case 'pick-item':
        state.selItem = state.selItem === Number(el.dataset.id) ? null : Number(el.dataset.id);
        render();
        break;
      case 'day-tap':
        onDayTap(el.dataset.date);
        break;
      case 'remove-chip':
        onRemoveChip(el.dataset.date, Number(el.dataset.item));
        break;
      case 'auto-split':
        onAutoSplit();
        break;
      case 'send-plan':
        onSendPlan(false);
        break;
      case 'confirm-send-plan':
        onSendPlan(true);
        break;
      case 'clear-draft':
        cleanupDraft(Number(el.dataset.item));
        render();
        break;
      case 'submit-sub':
        onSubmitSub(Number(el.dataset.item));
        break;
      case 'clear-sub':
        onClearSub(Number(el.dataset.id));
        break;
      case 'confirm-sub':
        onConfirmSub(Number(el.dataset.id));
        break;
      case 'open-media': {
        var info = findSubInfo(Number(el.dataset.id));
        if (info) {
          state.sheet = { type: 'media', sub: info };
          render();
        } else {
          showToast('인증을 찾을 수 없어요.');
        }
        break;
      }
      case 'dismiss-notif': {
        var nid = Number(el.dataset.id);
        if (state.role === 'teacher') {
          api('/api/teacher/notifications/' + nid + '/read', { method: 'POST' })
            .then(refresh)
            .catch(function () {});
        } else if (state.role === 'student') {
          api('/api/student/notifications/' + nid + '/read', { method: 'POST' })
            .then(refresh)
            .catch(function () {});
        }
        break;
      }
      case 'mark-all-read':
        api('/api/teacher/notifications/read-all', { method: 'POST' })
          .then(refresh)
          .catch(function (err) {
            showToast(err.message);
          });
        break;
      case 'toggle-notifs':
        state.showAllNotifs = !state.showAllNotifs;
        render();
        break;
      case 'copy-code':
        onCopyCode(Number(el.dataset.student), el.dataset.kind);
        break;
      case 'open-rename': {
        var rs = findStudent(Number(el.dataset.student));
        state.renameDraft = rs ? rs.name : '';
        state.sheet = { type: 'rename', student: Number(el.dataset.student) };
        render();
        break;
      }
      case 'confirm-rename':
        onConfirmRename();
        break;
      case 'open-add-student':
        state.addName = '';
        state.addError = '';
        state.sheet = { type: 'addStudent' };
        render();
        break;
      case 'confirm-add-student':
        onConfirmAddStudent();
        break;
      case 'copy-issued':
        onCopyIssued(el.dataset.kind === 'parent' ? 'parent' : 'student', el.dataset.name || '', el.dataset.code || '');
        break;
      case 'open-regen':
        state.sheet = { type: 'regen', student: Number(el.dataset.student) };
        render();
        break;
      case 'confirm-regen':
        onConfirmRegen(el.dataset.kind === 'parent' ? 'parent' : 'student');
        break;
      case 'open-tone':
        state.sheet = { type: 'tone', student: Number(el.dataset.student), tone: state.lastTone || 'warm' };
        render();
        break;
      case 'pick-tone':
        if (state.sheet && state.sheet.type === 'tone') {
          state.sheet.tone = el.dataset.tone;
          state.lastTone = el.dataset.tone;
          render();
        }
        break;
      case 'send-recommend':
        onSendRecommend();
        break;
      case 'new-student':
        state.newItem.studentId = Number(el.dataset.id);
        render();
        break;
      case 'new-method':
        state.newItem.method = el.dataset.method === 'video' ? 'video' : 'photo';
        render();
        break;
      case 'add-item':
        onAddItem();
        break;
      case 'delete-item': {
        var c = state.check;
        var found = null;
        if (c) {
          c.itemsByStudent.forEach(function (s) {
            s.items.forEach(function (it) {
              if (it.id === Number(el.dataset.id)) found = { title: it.title, studentName: s.name };
            });
          });
        }
        state.sheet = { type: 'delete', itemId: Number(el.dataset.id), info: found || { title: '', studentName: '' } };
        render();
        break;
      }
      case 'confirm-delete':
        if (state.sheet && state.sheet.itemId) onDeleteItem(state.sheet.itemId);
        break;
      case 'close-sheet':
        state.sheet = null;
        render();
        break;
      case 'open-logout':
        state.sheet = { type: 'logout' };
        render();
        break;
      case 'confirm-logout':
        doLogout();
        break;
      case 'push-tap':
        if (!state.pushSupported) {
          state.sheet = { type: 'push' };
          render();
        } else if (state.isIOS && !state.standalone) {
          state.sheet = { type: 'push' };
          render();
        } else if (state.pushSubscribed) {
          state.sheet = { type: 'push' };
          render();
        } else {
          subscribePush();
        }
        break;
      case 'push-subscribe':
        subscribePush();
        break;
      case 'push-test':
        sendTestPush();
        break;
      case 'push-off':
        turnOffPush();
        break;
      case 'dismiss-ios':
        state.iosDismissed = true;
        try {
          localStorage.setItem('thp.iosDismissed', '1');
        } catch (e) {}
        render();
        break;
      case 'dismiss-install':
        state.installDismissed = true;
        try {
          localStorage.setItem('thp.installDismissed', '1');
        } catch (e) {}
        render();
        break;
      case 'install-app':
        if (state.installPrompt) {
          var promptEvent = state.installPrompt;
          state.installPrompt = null;
          promptEvent.prompt();
          promptEvent.userChoice
            .catch(function () {})
            .then(function () {
              render();
            });
        } else {
          state.sheet = { type: 'install' };
          render();
        }
        break;
    }
  }

  function onChange(e) {
    var t = e.target;
    if (!t || !t.matches) return;
    if (t.matches('input[type="file"][data-file-item]')) {
      var f = t.files && t.files[0];
      onPickFile(Number(t.dataset.fileItem), f);
      return;
    }
    if (t.matches('input[type="time"][data-due-date]')) {
      var date = t.dataset.dueDate;
      var v = t.value;
      if (/^\d{2}:\d{2}$/.test(v)) {
        api('/api/student/due', { method: 'PUT', body: { date: date, time: v } })
          .then(function () {
            showToast(hmToLabel(v) + '로 마감 시간을 바꿨어요');
            return refresh();
          })
          .catch(function (err) {
            showToast(err.message);
            refresh().catch(function () {});
          });
      }
      return;
    }
  }

  function onInput(e) {
    var t = e.target;
    if (!t || !t.matches) return;
    if (t.matches('[data-fb-key]')) state.feedback[Number(t.dataset.fbKey)] = t.value;
    if (t.id === 'new-title') state.newItem.title = t.value;
    if (t.id === 'rename-input') state.renameDraft = t.value;
    if (t.id === 'add-student-input') {
      state.addName = t.value;
      if (state.addError) {
        state.addError = '';
        var errEl = document.querySelector('.sheet-error');
        if (errEl) errEl.remove();
      }
    }
    if (t.id === 'login-code') {
      state.loginCode = t.value;
      if (state.loginError) {
        state.loginError = '';
        var errEl = document.querySelector('.login-error');
        if (errEl) errEl.remove();
      }
    }
  }

  function onKeydown(e) {
    if (e.key === 'Escape' && state.sheet) {
      state.sheet = null;
      render();
      return;
    }
    if (e.key === 'Enter' && e.target && e.target.id === 'login-code') {
      e.preventDefault();
      doLogin();
      return;
    }
    if (e.key === 'Enter' && e.target && e.target.id === 'add-student-input') {
      e.preventDefault();
      onConfirmAddStudent();
      return;
    }
    if (
      (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') &&
      e.target &&
      e.target.matches &&
      e.target.matches('[role="button"][data-act]')
    ) {
      e.preventDefault();
      e.target.click();
    }
  }

  /* ================= boot & polling ================= */
  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return Promise.resolve();
    return navigator.serviceWorker
      .register('/sw.js')
      .then(function () {
        return navigator.serviceWorker.ready;
      })
      .catch(function (err) {
        console.warn('[sw] 서비스 워커 등록 실패:', err);
      });
  }

  function boot() {
    detectPlatform();
    state.token = null;
    try {
      state.token = localStorage.getItem(TOKEN_KEY);
    } catch (e) {}

    if (!state.token) {
      state.loading = false;
      render();
      registerServiceWorker().then(function () {
        return refreshPushState();
      }).then(function () {
        if (!state.token) render();
      });
      return;
    }

    api('/api/me')
      .then(function (me) {
        applyMe(me);
        return loadData();
      })
      .then(function () {
        state.loading = false;
        state.fingerprint = JSON.stringify([state.data, state.check]);
        render();
        return registerServiceWorker()
          .then(function () {
            return refreshPushState();
          })
          .then(function () {
            syncPushSilently();
          });
      })
      .catch(function (err) {
        state.loading = false;
        if (err && err.status === 401) {
          clearSession();
          state.loginError = '';
          render();
        } else {
          state.loadError = (err && err.message) || '불러오지 못했어요.';
          render();
        }
      });
  }

  document.addEventListener('click', onClick);
  document.addEventListener('change', onChange);
  document.addEventListener('input', onInput);
  document.addEventListener('keydown', onKeydown);

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    state.installPrompt = e;
    if (isMainScreen()) render();
  });
  window.addEventListener('appinstalled', function () {
    state.installPrompt = null;
    render();
  });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && state.token && state.role && !state.sheet) silentRefresh();
  });

  // 다른 기기에서 바뀐 내용(새 알림·인증 등)을 20초마다 조용히 맞춥니다.
  setInterval(function () {
    if (!state.token || !state.role) return;
    if (document.visibilityState !== 'visible') return;
    if (state.sheet || state.busyAction) return;
    var ae = document.activeElement;
    if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA')) return;
    if (Object.keys(state.drafts).length) return;
    silentRefresh();
  }, 20000);

  // "오늘 숙제" 마감 카운트다운 (텍스트만 갱신)
  setInterval(function () {
    var el = document.querySelector('[data-countdown]');
    if (!el) return;
    if (state.role !== 'student' || state.tab !== 1 || !state.data || !state.data.todayData) return;
    var td = state.data.todayData;
    var dItems = td.items;
    var dSubs = dItems.filter(function (it) {
      return !!it.sub;
    });
    if (dItems.length && dSubs.length === dItems.length) {
      el.textContent = '오늘 숙제를 모두 인증했어요';
      return;
    }
    if (td.past) {
      el.textContent = '마감이 지났어요';
      return;
    }
    var p = td.due.split(':');
    var t = new Date();
    t.setHours(Number(p[0]), Number(p[1]), 0, 0);
    var diff = t.getTime() - Date.now();
    if (diff <= 0) {
      el.textContent = '마감이 지났어요';
      return;
    }
    var hrs = Math.floor(diff / 3600000);
    var mins = Math.max(1, Math.round((diff % 3600000) / 60000));
    el.textContent = hrs >= 1 ? '마감까지 ' + hrs + '시간 ' + mins + '분 남았어요' : '마감까지 ' + mins + '분 남았어요';
  }, 30000);

  boot();
})();
