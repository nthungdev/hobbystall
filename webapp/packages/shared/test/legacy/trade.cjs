/** Pure trade-form logic shared by its Apps Script endpoints, its sidebar client and Node tests. */
var TradeLogic = (function () {
  'use strict';

  var TRANSACTION_TYPES = ['BUY', 'SELL'];
  var VARIANTS = ['Normal', 'Reverse Holo', 'Holofoil', 'Poké Ball', 'Master Ball'];
  var MAX_TEXT_LENGTH = 200;
  var MAX_NOTE_LENGTH = 1000;
  // Legacy fallback when the history tab has no note header.
  var NOTE_FALLBACK_COLUMN = 10;
  // Legacy never wrote column H (the "%" column of both history tabs), whatever its header says.
  var PROTECTED_COLUMN = 8;
  var HISTORY_SHEET_NAMES = { BUY: ['Buy History', 'Buy'], SELL: ['Sell History', 'Sell'] };
  var MISSING_SHEET_ERROR = 'Matching sheet not found!';
  // TCGplayer sub_type_name (lower-cased) → legacy variant; anything else counts as Normal.
  var SUB_TYPE_VARIANTS = { normal: 'Normal', holofoil: 'Holofoil', 'reverse holofoil': 'Reverse Holo' };
  var DEFAULT_VARIANT_ORDER = ['Normal', 'Holofoil', 'Reverse Holo'];
  // PokeWallet set language labels kept in the Set list; '' covers sets the API leaves unlabelled.
  var SET_LANGUAGES = ['', 'en', 'english', 'ja', 'jp', 'japanese'];

  var BUY_KEYWORDS = {
    date: ['date'], name: ['product name', 'item', 'name'], category: ['category', 'set'],
    qty: ['qty', 'quantity'], price: ['price / item', 'price/item'],
    marketPrice: ['market price', 'market', 'value', 'tcg price'], total: ['total'], where: ['where'], note: ['note', 'notes']
  };

  // `percent` stays so header-row scoring matches legacy; the "%" column itself is never written.
  var SELL_KEYWORDS = {
    date: ['date'], customer: ['customer', 'where'], name: ['product name', 'item', 'name'], category: ['category', 'set'],
    qty: ['quantity', 'quantity sold', 'qty'], price: ['sell price', 'price/unit', 'price / unit'],
    marketPrice: ['market price', 'market', 'value', 'tcg price'], percent: ['%'], total: ['total revenue', 'total'],
    note: ['note', 'notes']
  };

  var BUY_LOCATION_KEYWORDS = ['where', 'market', 'supplier', 'source'];
  var SELL_LOCATION_KEYWORDS = ['customer', 'buyer', 'sell'];

  var coreModule = null;
  // Resolved at call time so file load order never matters: global in Apps Script/browser, require() in Node.
  function core() {
    if (!coreModule) coreModule = typeof CoreLogic !== 'undefined' ? CoreLogic : require('./core.cjs');
    return coreModule;
  }

  /** Trimmed text of a truthy cell, else '' (legacy `cell ? cell.toString().trim() : ""`). */
  function cellString(cell) {
    return cell ? String(cell).trim() : '';
  }

  /** Zero-pads purely numeric card numbers (each side of "a/b") to 3 digits. */
  function padProductNumber(number) {
    var pad = function (part) { return /^\d+$/.test(part) && part.length < 3 ? part.padStart(3, '0') : part; };
    if (number.indexOf('/') !== -1) {
      var parts = number.split('/');
      return pad(parts[0].trim()) + '/' + pad(parts[1].trim());
    }
    return pad(number);
  }

  /**
   * [{fullName, category}] from Product List (A category, B card name, C number; name + padded number)
   * followed by Sealed List (A category, B product name). Rows without a name are skipped.
   */
  function masterProducts(productValues, sealedValues) {
    var products = [];
    var prod = core().asArray(productValues);
    for (var i = 1; i < prod.length; i++) {
      var cardName = cellString(prod[i][1]);
      if (cardName === '') continue;
      var number = cellString(prod[i][2]);
      if (number !== '') number = padProductNumber(number);
      products.push({ fullName: number !== '' ? cardName + ' ' + number : cardName, category: cellString(prod[i][0]) });
    }
    var sealed = core().asArray(sealedValues);
    for (var j = 1; j < sealed.length; j++) {
      var prodName = cellString(sealed[j][1]);
      if (prodName !== '') products.push({ fullName: prodName, category: cellString(sealed[j][0]) });
    }
    return products;
  }

  /** Product Name for a PokeWallet card: name plus padded number (legacy format), or the name alone. */
  function productName(card) {
    var c = core();
    var name = c.toText(card && card.name).trim();
    var number = c.toText(card && card.number).trim();
    return number !== '' ? name + ' ' + padProductNumber(number) : name;
  }

  /** Legacy variant for a TCGplayer sub_type_name (case-insensitive), or null when unmapped. */
  function mappedVariant(subType) {
    var key = core().toText(subType).trim().toLowerCase();
    return Object.prototype.hasOwnProperty.call(SUB_TYPE_VARIANTS, key) ? SUB_TYPE_VARIANTS[key] : null;
  }

  /** Legacy variant for a TCGplayer sub_type_name; unmapped names fall back to Normal. */
  function variantForSubType(subType) {
    return mappedVariant(subType) || 'Normal';
  }

  function pricedEntries(card) {
    var tcg = card && core().isObject(card.tcgplayer) ? card.tcgplayer : null;
    return core().asArray(tcg && tcg.prices).filter(function (p) {
      return core().isObject(p) && typeof p.market === 'number' && isFinite(p.market);
    });
  }

  /** True when the card carries at least one TCGplayer market price. */
  function hasMarketPrice(card) {
    return pricedEntries(card).length > 0;
  }

  /**
   * TCGplayer market price for a legacy variant, or null. An exact sub-type match wins; Normal falls back to the
   * first unmapped sub-type (e.g. a sealed product's only price) because unmapped names map to Normal.
   */
  function marketPriceForVariant(card, variant) {
    var entries = pricedEntries(card);
    for (var i = 0; i < entries.length; i++) {
      if (mappedVariant(entries[i].variant) === variant) return entries[i].market;
    }
    if (variant !== 'Normal') return null;
    for (var j = 0; j < entries.length; j++) {
      if (mappedVariant(entries[j].variant) === null) return entries[j].market;
    }
    return null;
  }

  /** Variant to pre-select for a card: the first priced variant in DEFAULT_VARIANT_ORDER, else Normal. */
  function defaultVariant(card) {
    for (var i = 0; i < DEFAULT_VARIANT_ORDER.length; i++) {
      if (marketPriceForVariant(card, DEFAULT_VARIANT_ORDER[i]) !== null) return DEFAULT_VARIANT_ORDER[i];
    }
    var entries = pricedEntries(card);
    return entries.length ? variantForSubType(entries[0].variant) : 'Normal';
  }

  /**
   * Distinct set names for the Set datalist from normalized PokeWallet sets (order kept, so newest first). Only
   * English, Japanese and unlabelled sets are kept: the default search language returns EN and JA together.
   */
  function setNameOptions(sets) {
    var c = core();
    var seen = Object.create(null);
    var names = [];
    c.asArray(sets).forEach(function (set) {
      if (!c.isObject(set)) return;
      var language = c.toText(set.language).trim().toLowerCase();
      if (SET_LANGUAGES.indexOf(language) === -1) return;
      var name = c.toText(set.name).trim();
      if (name !== '' && !seen[name]) {
        seen[name] = true;
        names.push(name);
      }
    });
    return names;
  }

  /** Non-empty values below the header in the first Config column whose header matches a keyword. */
  function configValues(values, keywords) {
    var data = core().asArray(values);
    if (data.length <= 1) return [];
    var headers = data[0].map(function (h) { return core().toText(h).toLowerCase().trim(); });
    var colIdx = headers.findIndex(function (cellText) { return core().matchesKeyword(cellText, keywords); });
    if (colIdx === -1) return [];
    var results = [];
    for (var i = 1; i < data.length; i++) {
      var text = cellString(data[i][colIdx]);
      if (text !== '') results.push(text);
    }
    return results;
  }

  /** {buyLocs, sellLocs} from the Config grid. */
  function formLocations(configGrid) {
    return {
      buyLocs: configValues(configGrid, BUY_LOCATION_KEYWORDS),
      sellLocs: configValues(configGrid, SELL_LOCATION_KEYWORDS)
    };
  }

  /**
   * Index of the history tab for BUY/SELL: the exact names Update Inventory reads ("Buy History", then "Buy";
   * "Sell History", then "Sell") win, matched case-insensitively like getSheetByName, else the first tab whose name
   * contains "buy"/"sell" case-insensitively; -1 if none.
   */
  function findHistorySheetIndex(sheetNames, type) {
    var names = core().asArray(sheetNames).map(function (name) { return core().toText(name).toLowerCase(); });
    var exact = HISTORY_SHEET_NAMES[type === 'BUY' ? 'BUY' : 'SELL'];
    for (var i = 0; i < exact.length; i++) {
      var idx = names.indexOf(exact[i].toLowerCase());
      if (idx !== -1) return idx;
    }
    var needle = type === 'BUY' ? 'buy' : 'sell';
    return names.findIndex(function (name) { return name.indexOf(needle) !== -1; });
  }

  /**
   * Row after the last non-empty cell of a one-column values grid starting at row 1; 2 when all empty. With a
   * 0-based headerRowIdx, never earlier than the first data row below the header (headerRowIdx + 2).
   */
  function nextAvailableRow(columnValues, headerRowIdx) {
    var values = core().asArray(columnValues);
    var row = 2;
    for (var i = values.length - 1; i >= 0; i--) {
      if (core().toText(values[i][0]).trim() !== '') {
        row = i + 2;
        break;
      }
    }
    return typeof headerRowIdx === 'number' && headerRowIdx >= 0 ? Math.max(row, headerRowIdx + 2) : row;
  }

  /** 1-based columns that are never written: column H (legacy) plus every column whose header contains "%". */
  function percentColumns(headerRow) {
    var columns = [PROTECTED_COLUMN];
    core().asArray(headerRow).forEach(function (cell, i) {
      if (core().toText(cell).indexOf('%') !== -1 && i + 1 !== PROTECTED_COLUMN) columns.push(i + 1);
    });
    return columns;
  }

  /** Validates a raw transaction from the client; throws user errors. Text is trimmed but not yet cell-escaped. */
  function validateTransaction(data) {
    var c = core();
    if (!c.isObject(data)) throw c.userError('Invalid transaction.');
    if (TRANSACTION_TYPES.indexOf(data.type) === -1) throw c.userError('Transaction type must be BUY or SELL.');
    var variant = c.readText(data.variant, 'Variant', MAX_TEXT_LENGTH, false) || 'Normal';
    if (VARIANTS.indexOf(variant) === -1) throw c.userError('Unknown variant.');
    var name = c.readText(data.name, 'Product name', MAX_TEXT_LENGTH, true);
    var category = c.readText(data.category, 'Category', MAX_TEXT_LENGTH, true);
    var quantity = c.readAmount(data.quantity, 'Quantity', true);
    // Update Inventory counts a 0 quantity as 1, so it must never be stored.
    if (quantity <= 0) throw c.userError('Quantity must be more than 0.');
    var price = c.readAmount(data.price, 'Price', true);
    return {
      type: data.type,
      name: name,
      category: category,
      variant: variant,
      quantity: quantity,
      price: price,
      marketPrice: c.readAmount(data.marketPrice, 'Market price', false),
      where: c.readText(data.where, data.type === 'BUY' ? 'Where' : 'Customer', MAX_TEXT_LENGTH, false),
      date: c.readIsoDay(data.date, 'Date'),
      note: c.readText(data.note, 'Note', MAX_NOTE_LENGTH, false)
    };
  }

  /**
   * Ordered [{column (1-based), value}] writes for a validated transaction, given detected column indices
   * (0-based, -1 when missing). Text values are formula-escaped; today is the fallback date string. The note
   * goes to column 10 (legacy) when its header is missing or sits in one of protectedColumns.
   */
  function transactionWrites(tx, indices, today, protectedColumns) {
    var c = core();
    var writes = [];
    var add = function (idx, value) {
      if (idx !== -1 && idx !== undefined) writes.push({ column: idx + 1, value: value });
    };
    var productName = tx.variant !== 'Normal' ? tx.name + ' (' + tx.variant + ')' : tx.name;
    add(indices.date, tx.date || today);
    add(indices.name, c.cellText(productName));
    add(indices.category, c.cellText(tx.category));
    add(indices.qty, tx.quantity);
    add(indices.price, tx.price);
    add(indices.total, tx.quantity * tx.price);
    add(tx.type === 'BUY' ? indices.where : indices.customer, c.cellText(tx.where));
    add(indices.marketPrice, tx.marketPrice === null ? '' : tx.marketPrice);
    var noteColumn = indices.note !== -1 && indices.note !== undefined ? indices.note + 1 : NOTE_FALLBACK_COLUMN;
    if (c.asArray(protectedColumns).indexOf(noteColumn) !== -1) noteColumn = NOTE_FALLBACK_COLUMN;
    writes.push({ column: noteColumn, value: c.cellText(tx.note) });
    return writes;
  }

  /**
   * Splits writes into {writes, skipped}: a write is skipped when its column is protected, already planned by an
   * earlier write (first wins, so data fields beat the trailing note), or the target cell already holds a formula
   * or a value (array-formula output has no formula of its own). formulas[i] and currentValues[i] describe
   * 1-based column i + 1 of the target row.
   */
  function planWrites(writes, protectedColumns, formulas, currentValues) {
    var c = core();
    var out = { writes: [], skipped: [] };
    var planned = [];
    c.asArray(writes).forEach(function (w) {
      var occupied = c.toText(c.asArray(formulas)[w.column - 1]) !== '' ||
        c.toText(c.asArray(currentValues)[w.column - 1]) !== '';
      if (c.asArray(protectedColumns).indexOf(w.column) !== -1 || occupied || planned.indexOf(w.column) !== -1) {
        if (out.skipped.indexOf(w.column) === -1) out.skipped.push(w.column);
      } else {
        planned.push(w.column);
        out.writes.push(w);
      }
    });
    return out;
  }

  return {
    TRANSACTION_TYPES: TRANSACTION_TYPES,
    VARIANTS: VARIANTS,
    MAX_TEXT_LENGTH: MAX_TEXT_LENGTH,
    MAX_NOTE_LENGTH: MAX_NOTE_LENGTH,
    NOTE_FALLBACK_COLUMN: NOTE_FALLBACK_COLUMN,
    PROTECTED_COLUMN: PROTECTED_COLUMN,
    HISTORY_SHEET_NAMES: HISTORY_SHEET_NAMES,
    MISSING_SHEET_ERROR: MISSING_SHEET_ERROR,
    BUY_KEYWORDS: BUY_KEYWORDS,
    SELL_KEYWORDS: SELL_KEYWORDS,
    BUY_LOCATION_KEYWORDS: BUY_LOCATION_KEYWORDS,
    SELL_LOCATION_KEYWORDS: SELL_LOCATION_KEYWORDS,
    padProductNumber: padProductNumber,
    masterProducts: masterProducts,
    productName: productName,
    variantForSubType: variantForSubType,
    hasMarketPrice: hasMarketPrice,
    marketPriceForVariant: marketPriceForVariant,
    defaultVariant: defaultVariant,
    setNameOptions: setNameOptions,
    configValues: configValues,
    formLocations: formLocations,
    findHistorySheetIndex: findHistorySheetIndex,
    nextAvailableRow: nextAvailableRow,
    percentColumns: percentColumns,
    validateTransaction: validateTransaction,
    transactionWrites: transactionWrites,
    planWrites: planWrites
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = TradeLogic;
