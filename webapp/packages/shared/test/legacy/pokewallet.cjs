/** Pure PokeWallet API logic: param validation, URL builders, response normalization, quota and errors. */
var PokeWalletLogic = (function () {
  'use strict';

  var API_BASE = 'https://api.pokewallet.io';
  var SEARCH_LIMIT = 100;
  var SET_LIMIT = 200;
  var MAX_PAGE = 1000;
  var MAX_QUERY_LENGTH = 200;
  var API_KEY_MENU_PATH = 'HobbyStall → Settings → Set PokeWallet API key…';

  var LANGUAGE_OPTIONS = [
    { value: '', label: 'Default (EN/JA)' },
    { value: 'de', label: 'German' },
    { value: 'es', label: 'Spanish' },
    { value: 'fr', label: 'French' },
    { value: 'it', label: 'Italian' },
    { value: 'pt', label: 'Portuguese' },
    { value: 'ko', label: 'Korean' },
    { value: 'zh-cn', label: 'Chinese (Simplified)' },
    { value: 'zh-tw', label: 'Chinese (Traditional)' },
    { value: 'th', label: 'Thai' },
    { value: 'id', label: 'Indonesian' }
  ];
  var DEFAULT_LANGS = ['', 'en', 'ja'];

  var CARD_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
  var SET_ID_RE = /^\d{1,12}$/;
  var IMAGE_MIME_TYPES = ['image/jpeg', 'image/webp', 'image/png'];
  var SAFE_LINK_HOSTS = ['tcgplayer.com'];

  var coreModule = null;
  // Resolved at call time so file load order never matters: global in Apps Script/browser, require() in Node.
  function core() {
    if (!coreModule) coreModule = typeof CoreLogic !== 'undefined' ? CoreLogic : require('./core.cjs');
    return coreModule;
  }
  function userError(message) { return core().userError(message); }
  function toNumber(value) { return core().toNumber(value); }
  function toInt(value) { return core().toInt(value); }
  function toText(value) { return core().toText(value); }
  function asArray(value) { return core().asArray(value); }
  function isObject(value) { return core().isObject(value); }
  function foldText(value) { return core().foldText(value); }

  /** True for https URLs on an allowed marketplace host without characters that could break out of an attribute. */
  function isSafeHttpsUrl(url) {
    if (typeof url !== 'string' || url.length > 2048 || !/^https:\/\/[^\s"'<>\\]+$/i.test(url)) return false;
    // Host ends at the first '/', '?' or '#'; reject userinfo ('@') and explicit ports.
    var host = url.slice(8).split(/[\/?#]/)[0].toLowerCase();
    if (!/^[a-z0-9.-]+$/.test(host)) return false;
    for (var i = 0; i < SAFE_LINK_HOSTS.length; i++) {
      var allowed = SAFE_LINK_HOSTS[i];
      if (host === allowed || host.slice(-(allowed.length + 1)) === '.' + allowed) return true;
    }
    return false;
  }

  /** Maps a language to the API value: '' for default, a whitelisted code, or throws. */
  function normalizeLang(lang) {
    var value = foldText(lang).trim();
    if (DEFAULT_LANGS.indexOf(value) !== -1) return '';
    for (var i = 0; i < LANGUAGE_OPTIONS.length; i++) {
      if (LANGUAGE_OPTIONS[i].value === value) return value;
    }
    throw userError('Unsupported language.');
  }

  /** Validates a 1-based page number; empty means 1. */
  function normalizePage(page) {
    if (page === undefined || page === null || page === '') return 1;
    var n = toInt(page);
    if (n === null || n < 1 || n > MAX_PAGE) throw userError('Invalid page number.');
    return n;
  }

  /** Validates a numeric PokeWallet set id. */
  function normalizeSetId(setId) {
    var value = toText(setId).trim();
    if (!SET_ID_RE.test(value)) throw userError('Invalid set.');
    return value;
  }

  /** Validates a PokeWallet card id (letters, digits, '_' and '-'). */
  function normalizeCardId(id) {
    var value = toText(id).trim();
    if (!CARD_ID_RE.test(value)) throw userError('Invalid card id.');
    return value;
  }

  /** Trims and collapses whitespace in a search query; throws if empty or too long. */
  function normalizeQuery(query) {
    var value = toText(query).replace(/\s+/g, ' ').trim();
    if (!value) throw userError('Enter something to search for.');
    if (value.length > MAX_QUERY_LENGTH) throw userError('Search text is too long.');
    return value;
  }

  /** Builds an encoded query string, skipping empty values. */
  function buildQueryString(params) {
    var parts = [];
    for (var key in params) {
      if (!Object.prototype.hasOwnProperty.call(params, key)) continue;
      var value = params[key];
      if (value === undefined || value === null || value === '') continue;
      parts.push(encodeURIComponent(key) + '=' + encodeURIComponent(String(value)));
    }
    return parts.length ? '?' + parts.join('&') : '';
  }

  /** URL for GET /search with validated params. */
  function searchUrl(query, page, lang) {
    return API_BASE + '/search' + buildQueryString({
      q: normalizeQuery(query),
      page: normalizePage(page),
      limit: SEARCH_LIMIT,
      lang: normalizeLang(lang)
    });
  }

  /** URL for GET /sets. */
  function setsUrl() {
    return API_BASE + '/sets';
  }

  /** URL for GET /sets/:set_id with validated params. */
  function setCardsUrl(setId, page, lang) {
    return API_BASE + '/sets/' + encodeURIComponent(normalizeSetId(setId)) + buildQueryString({
      page: normalizePage(page),
      limit: SET_LIMIT,
      lang: normalizeLang(lang)
    });
  }

  /** URL for GET /cards/:id. */
  function cardUrl(id, lang) {
    return API_BASE + '/cards/' + encodeURIComponent(normalizeCardId(id)) +
      buildQueryString({ lang: normalizeLang(lang) });
  }

  /** URL for GET /images/:id at low size. */
  function imageUrl(id) {
    return API_BASE + '/images/' + encodeURIComponent(normalizeCardId(id)) + buildQueryString({ size: 'low' });
  }

  function variantName(variant) {
    if (typeof variant === 'string') return variant;
    if (!isObject(variant)) return '';
    return toText(variant.name || variant.sub_type_name || variant.variant_type || variant.type);
  }

  function normalizeTcgPrice(price) {
    return {
      variant: toText(price.sub_type_name) || 'Default',
      market: toNumber(price.market_price),
      low: toNumber(price.low_price),
      mid: toNumber(price.mid_price),
      high: toNumber(price.high_price),
      directLow: toNumber(price.direct_low_price),
      updatedAt: toText(price.updated_at)
    };
  }

  /** Converts a raw API card into the compact shape used everywhere else; null if unusable. */
  function normalizeCard(raw) {
    if (!isObject(raw) || raw.id === null || raw.id === undefined || raw.id === '') return null;
    var info = isObject(raw.card_info) ? raw.card_info : {};
    var tcg = isObject(raw.tcgplayer) ? raw.tcgplayer : null;
    return {
      id: toText(raw.id),
      name: toText(info.name || info.clean_name),
      setName: toText(info.set_name),
      setCode: toText(info.set_code),
      setId: toText(info.set_id),
      number: toText(info.card_number),
      rarity: toText(info.rarity),
      cardType: toText(info.card_type),
      productType: info.product_type === 'sealed' ? 'sealed' : 'card',
      variants: asArray(info.variants).map(variantName).filter(Boolean),
      tcgplayer: tcg ? {
        url: isSafeHttpsUrl(tcg.url) ? tcg.url : '',
        prices: asArray(tcg.prices).filter(isObject).map(normalizeTcgPrice)
      } : null
    };
  }

  /** Normalizes a /cards/:id response (bare card or {data: card}); throws if no card. */
  function normalizeCardResponse(json) {
    var raw = isObject(json) && isObject(json.data) ? json.data : json;
    var card = normalizeCard(raw);
    if (!card) throw userError('Card not found.');
    return card;
  }

  /** Picks the card array from a list body: /search uses `results`, /sets/:id uses `cards`. */
  function rawCardArray(json, body) {
    if (Array.isArray(json)) return json;
    var keys = ['results', 'data', 'cards'];
    for (var i = 0; i < keys.length; i++) {
      if (asArray(body[keys[i]]).length) return body[keys[i]];
    }
    return [];
  }

  /** Normalizes a paged card list (/search or /sets/:id) into {cards, page, total, totalPages, hasMore}. */
  function normalizeCardList(json, requestedPage, limit) {
    var body = isObject(json) ? json : {};
    if (body.disambiguation) throw userError('That set code matches several sets. Pick the set from the Set dropdown instead.');
    var rawCards = rawCardArray(json, body);
    var cards = [];
    var seen = Object.create(null);
    for (var i = 0; i < rawCards.length; i++) {
      var card = normalizeCard(rawCards[i]);
      if (card && !seen[card.id]) {
        seen[card.id] = true;
        cards.push(card);
      }
    }
    var paging = isObject(body.pagination) ? body.pagination : {};
    var page = toInt(paging.page) || requestedPage || 1;
    var total = toInt(paging.total);
    if (total === null) total = toInt(body.total);
    var totalPages = toInt(paging.total_pages);
    if (totalPages === null && total !== null && limit) totalPages = Math.ceil(total / limit);
    var hasMore = totalPages !== null ? page < totalPages : rawCards.length >= (limit || Infinity);
    return { cards: cards, page: page, total: total, totalPages: totalPages, hasMore: hasMore };
  }

  var MONTHS = {
    jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5,
    jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
    oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12
  };
  var ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
  var TEXT_DATE_RE = /^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)\.?,?\s+(\d{4})$/i;

  /** Parses "28th March, 2025" or "2025-03-28" into a sortable YYYYMMDD number; null when unrecognized. */
  function parseReleaseDate(value) {
    var text = toText(value).trim();
    var year, month, day;
    var match = ISO_DATE_RE.exec(text);
    if (match) {
      year = Number(match[1]);
      month = Number(match[2]);
      day = Number(match[3]);
    } else {
      match = TEXT_DATE_RE.exec(text);
      if (!match) return null;
      var key = match[2].toLowerCase();
      if (!Object.prototype.hasOwnProperty.call(MONTHS, key)) return null;
      day = Number(match[1]);
      month = MONTHS[key];
      year = Number(match[3]);
    }
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return year * 10000 + month * 100 + day;
  }

  /** Normalizes /sets into [{id, name, code, language, releaseDate, cardCount}], newest first, undated last. */
  function normalizeSets(json) {
    var raw = Array.isArray(json) ? json : isObject(json) ? asArray(json.data) : [];
    return raw.filter(isObject).map(function (set) {
      return {
        id: toText(set.set_id),
        name: toText(set.name),
        code: toText(set.set_code),
        language: toText(set.language),
        releaseDate: toText(set.release_date),
        cardCount: toNumber(set.card_count)
      };
    }).filter(function (set) {
      return SET_ID_RE.test(set.id) && set.name;
    }).map(function (set) {
      return { set: set, date: parseReleaseDate(set.releaseDate) };
    }).sort(function (a, b) {
      if (a.date !== b.date) {
        if (a.date === null) return 1;
        if (b.date === null) return -1;
        return b.date - a.date;
      }
      return a.set.name.localeCompare(b.set.name);
    }).map(function (entry) {
      return entry.set;
    });
  }

  /** Reads remaining hour/day quota from response headers (any case); null when absent. */
  function parseQuota(headers) {
    var lower = {};
    for (var key in headers || {}) {
      if (Object.prototype.hasOwnProperty.call(headers, key)) lower[key.toLowerCase()] = headers[key];
    }
    var pick = function (name) {
      var value = lower[name];
      return toInt(Array.isArray(value) ? value[0] : value);
    };
    var hour = pick('x-ratelimit-remaining-hour');
    var day = pick('x-ratelimit-remaining-day');
    return hour === null && day === null ? null : { hour: hour, day: day };
  }

  /** User-facing message for an HTTP status (0 = network failure). */
  function errorForStatus(status, retryAfter, quota) {
    if (status === 0) return 'Could not reach PokeWallet. Check your connection and try again.';
    if (status === 400) return 'PokeWallet rejected the request. Check the search text and filters.';
    if (status === 401 || status === 403) {
      return 'PokeWallet rejected the API key. Use ' + API_KEY_MENU_PATH + ' to update it.';
    }
    if (status === 404) return 'Not found on PokeWallet.';
    if (status === 429) {
      if (quota && quota.day === 0) return 'Daily PokeWallet quota used up. Try again tomorrow.';
      return 'Hourly PokeWallet quota used up. Try again later.';
    }
    if (status === 503) {
      var seconds = toInt(retryAfter);
      return 'PokeWallet search timed out. ' +
        (seconds !== null && seconds > 0 ? 'Try again in ' + seconds + ' s.' : 'Try again shortly.');
    }
    if (status >= 500) return 'PokeWallet is having trouble. Try again later.';
    return 'Unexpected PokeWallet response (HTTP ' + status + ').';
  }

  /** Returns the content type if it is an allowed image type, else ''. */
  function imageMimeType(contentType) {
    var type = toText(contentType).split(';')[0].trim().toLowerCase();
    return IMAGE_MIME_TYPES.indexOf(type) !== -1 ? type : '';
  }

  return {
    API_BASE: API_BASE,
    SEARCH_LIMIT: SEARCH_LIMIT,
    SET_LIMIT: SET_LIMIT,
    MAX_QUERY_LENGTH: MAX_QUERY_LENGTH,
    API_KEY_MENU_PATH: API_KEY_MENU_PATH,
    LANGUAGE_OPTIONS: LANGUAGE_OPTIONS,
    isSafeHttpsUrl: isSafeHttpsUrl,
    normalizeLang: normalizeLang,
    normalizePage: normalizePage,
    normalizeSetId: normalizeSetId,
    normalizeCardId: normalizeCardId,
    normalizeQuery: normalizeQuery,
    buildQueryString: buildQueryString,
    searchUrl: searchUrl,
    setsUrl: setsUrl,
    setCardsUrl: setCardsUrl,
    cardUrl: cardUrl,
    imageUrl: imageUrl,
    normalizeCard: normalizeCard,
    normalizeCardResponse: normalizeCardResponse,
    normalizeCardList: normalizeCardList,
    parseReleaseDate: parseReleaseDate,
    normalizeSets: normalizeSets,
    parseQuota: parseQuota,
    errorForStatus: errorForStatus,
    imageMimeType: imageMimeType
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = PokeWalletLogic;
