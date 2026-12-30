/** Pure inventory and conversion logic shared by its Apps Script endpoints and Node tests. */
var InventoryLogic = (function () {
  'use strict';

  var MAX_PRODUCT_LENGTH = 200;
  var MAX_CONVERSION_NOTE_LENGTH = 1000;
  // The convert sidebar offers up to 3 target products.
  var MAX_CONVERSION_TARGETS = 3;
  var CONVERSIONS_HEADERS = [
    'Date', 'From Product', 'From Qty', 'To Product', 'To Qty', 'Cost Transferred', 'Unit Cost After Conversion', 'Note'
  ];
  // [1-based column, number format] applied to every new Conversions row.
  var CONVERSION_FORMATS = [[1, 'yyyy-mm-dd'], [3, '#,##0'], [5, '#,##0'], [6, '$#,##0.00'], [7, '$#,##0.00']];
  var INVENTORY_HEADER_ROW = 2;
  var INVENTORY_START_ROW = 3;
  var INVENTORY_COLUMNS = 13;
  // J–M: J is filled by Fill Market Prices, K–M are per-row formulas over it.
  var INVENTORY_MARKET_COLUMN = 10;
  var INVENTORY_MARKET_HEADERS = ['Market Price', 'Market Value', 'Unrealized Profit', 'Unrealized Margin'];
  // [1-based column, number format] applied to the Inventory output rows (A–M).
  var INVENTORY_FORMATS = [
    [3, '#,##0'], [6, '#,##0'],
    [4, '$#,##0.00'], [5, '$#,##0.00'], [7, '$#,##0.00'], [8, '$#,##0.00'],
    [9, '0.00%'],
    [10, '$#,##0.00'], [11, '$#,##0.00'], [12, '$#,##0.00'], [13, '0.00%']
  ];

  var BUY_SCAN_KEYWORDS = {
    name: ['product name', 'item', 'name'],
    qty: ['qty', 'quantity'],
    total: ['total'],
    price: ['price / item', 'price/item', 'price'],
    category: ['category', 'set']
  };

  var SELL_SCAN_KEYWORDS = {
    name: ['product name', 'item', 'name'],
    qty: ['quantity', 'quantity sold', 'qty'],
    price: ['sell price', 'price/unit', 'price / unit', 'price'],
    total: ['total revenue', 'total']
  };

  var coreModule = null;
  // Resolved at call time so file load order never matters: global in Apps Script/browser, require() in Node.
  function core() {
    if (!coreModule) coreModule = typeof CoreLogic !== 'undefined' ? CoreLogic : require('./core.cjs');
    return coreModule;
  }

  /** Lowercased, whitespace-collapsed key for matching product names across sheets. */
  function normalizeKey(str) {
    if (!str) return '';
    return String(str).toLowerCase().replace(/\s+/g, ' ').trim();
  }

  /** Number from a cell value: numbers pass through, text drops everything but digits, "." and "-"; else 0. */
  function parseCurrency(val) {
    if (typeof val === 'number') return val;
    if (!val) return 0;
    var cleaned = String(val).replace(/[^0-9.-]+/g, '');
    return parseFloat(cleaned) || 0;
  }

  /**
   * Aggregates per-product totals from Buy, Sell and Conversions value grids (each may be null). Buy and
   * Sell columns are detected adaptively; Conversions uses the fixed layout of CONVERSIONS_HEADERS.
   * Returns items in first-seen order (object key order, so integer-like names come first, as in legacy).
   */
  function aggregateInventory(buyValues, sellValues, convValues) {
    var inventory = Object.create(null);

    function initItem(rawName, category) {
      var key = normalizeKey(rawName);
      if (!inventory[key]) {
        inventory[key] = {
          originalName: String(rawName).trim(),
          category: category || 'N/A',
          buyQty: 0,
          buyCost: 0,
          convertedInQty: 0,
          convertedInCost: 0,
          convertedOutQty: 0,
          convertedOutCost: 0,
          sellQty: 0,
          sellRevenue: 0
        };
      }
      if (category && category !== 'N/A' && inventory[key].category === 'N/A') inventory[key].category = category;
      return key;
    }

    if (buyValues) {
      var bCol = core().detectColumns(buyValues, BUY_SCAN_KEYWORDS);
      var b = bCol.indices;
      for (var i = bCol.headerRowIdx + 1; i < buyValues.length; i++) {
        var buyRow = buyValues[i];
        if (!buyRow[b.name]) continue;
        var category = (b.category !== -1 && buyRow[b.category]) ? String(buyRow[b.category]).trim() : 'N/A';
        var buyKey = initItem(buyRow[b.name], category);
        var buyQty = parseCurrency(buyRow[b.qty]) || 1;
        var priceUnit = b.price !== -1 ? parseCurrency(buyRow[b.price]) : 0;
        var totalCost = (b.total !== -1 && buyRow[b.total] !== '') ? parseCurrency(buyRow[b.total]) : buyQty * priceUnit;
        inventory[buyKey].buyQty += buyQty;
        inventory[buyKey].buyCost += totalCost;
      }
    }

    if (sellValues) {
      var sCol = core().detectColumns(sellValues, SELL_SCAN_KEYWORDS);
      var s = sCol.indices;
      for (var j = sCol.headerRowIdx + 1; j < sellValues.length; j++) {
        var sellRow = sellValues[j];
        if (!sellRow[s.name]) continue;
        var sellKey = initItem(sellRow[s.name], 'N/A');
        var sellQty = parseCurrency(sellRow[s.qty]) || 1;
        var unitPrice = s.price !== -1 ? parseCurrency(sellRow[s.price]) : 0;
        var rowTotal = (s.total !== -1 && sellRow[s.total] !== '' && parseCurrency(sellRow[s.total]) > 0)
          ? parseCurrency(sellRow[s.total])
          : sellQty * unitPrice;
        inventory[sellKey].sellQty += sellQty;
        inventory[sellKey].sellRevenue += rowTotal;
      }
    }

    if (convValues) {
      for (var c = 1; c < convValues.length; c++) {
        var conv = convValues[c];
        var costTransferred = parseCurrency(conv[5]);
        if (conv[1]) {
          var fromKey = initItem(conv[1], 'N/A');
          inventory[fromKey].convertedOutQty += parseCurrency(conv[2]);
          inventory[fromKey].convertedOutCost += costTransferred;
        }
        if (conv[3]) {
          var toKey = initItem(conv[3], 'N/A');
          inventory[toKey].convertedInQty += parseCurrency(conv[4]);
          inventory[toKey].convertedInCost += costTransferred;
        }
      }
    }

    var items = [];
    for (var k in inventory) items.push(inventory[k]);
    return items;
  }

  /**
   * Inventory output rows A–I: name, category, in stock, avg buy cost, inventory value, sell qty,
   * avg sold price, total profit, profit margin. Items with no stock movement are dropped. Text cells
   * are formula-escaped.
   */
  function inventoryRows(items) {
    var output = [];
    core().asArray(items).forEach(function (item) {
      var inStock = item.buyQty + item.convertedInQty - item.sellQty - item.convertedOutQty;
      var totalCostIn = item.buyCost + item.convertedInCost;
      var totalQtyIn = item.buyQty + item.convertedInQty;
      var avgBuyCost = totalQtyIn > 0 ? totalCostIn / totalQtyIn : 0;
      var avgSoldPrice = item.sellQty > 0 ? item.sellRevenue / item.sellQty : 0;
      if (totalQtyIn > 0 || item.sellQty > 0 || item.convertedOutQty > 0) {
        output.push([
          core().cellText(item.originalName),
          core().cellText(item.category),
          inStock,
          avgBuyCost,
          inStock * avgBuyCost,
          item.sellQty,
          avgSoldPrice,
          (avgSoldPrice - avgBuyCost) * item.sellQty,
          avgSoldPrice > 0 ? (avgSoldPrice - avgBuyCost) / avgSoldPrice : 0
        ]);
      }
    });
    return output;
  }

  /** Inventory J–M cells for a sheet row: Market Price (marketPrice or blank), then Market Value, Profit, Margin formulas. */
  function marketColumns(row, marketPrice) {
    var r = String(row);
    return [
      marketPrice === undefined || marketPrice === null ? '' : marketPrice,
      '=IF(OR(J' + r + '="",C' + r + '<=0),"",C' + r + '*J' + r + ')',
      '=IF(K' + r + '="","",K' + r + '-E' + r + ')',
      '=IF(OR(K' + r + '="",K' + r + '=0),"",L' + r + '/K' + r + ')'
    ];
  }

  /** Name + category key of an Inventory row; drops the apostrophe cellText adds, which Sheets does not store. */
  function marketKey(name, category) {
    var unescape = function (value) {
      var text = core().toText(value);
      return /^'[=+\-@]/.test(text) ? text.slice(1) : text;
    };
    return normalizeKey(unescape(name)) + '|' + normalizeKey(unescape(category));
  }

  /**
   * Carries Market Price values and notes over a rebuild: previous is [{name, category, value, note}] read from the
   * old rows, output the new A–I rows. Returns [{value, note}] aligned to output. Only finite numbers >= 0 carry
   * (text could turn into a formula when written back), each with its note; others and new products get blanks.
   * The first previous row wins on duplicate keys.
   */
  function carryOverMarket(previous, output) {
    var byKey = Object.create(null);
    core().asArray(previous).forEach(function (row) {
      var key = marketKey(row.name, row.category);
      var value = row.value;
      if (byKey[key] || typeof value !== 'number' || !isFinite(value) || value < 0) return;
      byKey[key] = { value: value, note: core().toText(row.note) };
    });
    return core().asArray(output).map(function (row) {
      return byKey[marketKey(row[0], row[1])] || { value: '', note: '' };
    });
  }

  /** Required amount that must be more than 0 (Update Inventory would count a stored 0 as 1). */
  function positiveQuantity(value, label) {
    var qty = core().readAmount(value, label, true);
    if (qty <= 0) throw core().userError(label + ' must be more than 0.');
    return qty;
  }

  /** Validates a raw conversion from the client; throws user errors. Text is trimmed but not yet cell-escaped. */
  function validateConversion(data) {
    var c = core();
    if (!c.isObject(data)) throw c.userError('Invalid conversion.');
    if (!Array.isArray(data.targets) || data.targets.length === 0) throw c.userError('Add at least 1 target product.');
    if (data.targets.length > MAX_CONVERSION_TARGETS) {
      throw c.userError('At most ' + MAX_CONVERSION_TARGETS + ' target products are allowed.');
    }
    var date = c.readIsoDay(data.date, 'Date');
    var fromProduct = c.readText(data.fromProduct, 'From product', MAX_PRODUCT_LENGTH, true);
    var fromQty = positiveQuantity(data.fromQty, 'From quantity');
    return {
      date: date,
      fromProduct: fromProduct,
      fromQty: fromQty,
      note: c.readText(data.note, 'Note', MAX_CONVERSION_NOTE_LENGTH, false),
      targets: data.targets.map(function (target, i) {
        var label = 'Target ' + (i + 1) + ' ';
        if (!c.isObject(target)) throw c.userError(label + 'is invalid.');
        var cost = c.readAmount(target.costTransferred, label + 'cost transferred', false);
        return {
          toProduct: c.readText(target.toProduct, label + 'product name', MAX_PRODUCT_LENGTH, true),
          toQty: positiveQuantity(target.toQty, label + 'quantity'),
          costTransferred: cost === null ? 0 : cost
        };
      })
    };
  }

  /** Conversions rows (CONVERSIONS_HEADERS layout), one per target; entryDate is the date or its fallback. */
  function conversionRows(conversion, entryDate) {
    var c = core();
    return conversion.targets.map(function (target) {
      return [
        entryDate,
        c.cellText(conversion.fromProduct),
        conversion.fromQty,
        c.cellText(target.toProduct),
        target.toQty,
        target.costTransferred,
        target.toQty > 0 ? target.costTransferred / target.toQty : 0,
        c.cellText(conversion.note)
      ];
    });
  }

  return {
    MAX_PRODUCT_LENGTH: MAX_PRODUCT_LENGTH,
    MAX_CONVERSION_NOTE_LENGTH: MAX_CONVERSION_NOTE_LENGTH,
    MAX_CONVERSION_TARGETS: MAX_CONVERSION_TARGETS,
    CONVERSIONS_HEADERS: CONVERSIONS_HEADERS,
    CONVERSION_FORMATS: CONVERSION_FORMATS,
    INVENTORY_HEADER_ROW: INVENTORY_HEADER_ROW,
    INVENTORY_START_ROW: INVENTORY_START_ROW,
    INVENTORY_COLUMNS: INVENTORY_COLUMNS,
    INVENTORY_MARKET_COLUMN: INVENTORY_MARKET_COLUMN,
    INVENTORY_MARKET_HEADERS: INVENTORY_MARKET_HEADERS,
    INVENTORY_FORMATS: INVENTORY_FORMATS,
    BUY_SCAN_KEYWORDS: BUY_SCAN_KEYWORDS,
    SELL_SCAN_KEYWORDS: SELL_SCAN_KEYWORDS,
    normalizeKey: normalizeKey,
    parseCurrency: parseCurrency,
    aggregateInventory: aggregateInventory,
    inventoryRows: inventoryRows,
    marketColumns: marketColumns,
    marketKey: marketKey,
    carryOverMarket: carryOverMarket,
    validateConversion: validateConversion,
    conversionRows: conversionRows
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = InventoryLogic;
