// Uses the lightue v1.0.3 global function-style API:
//   L([props, ]...children), useState, tag.class(props, ...children),
//   and stateArray.map(...) returning a ListNode for item-level DOM updates.
// Interactions:
//   drag / shift-click to select a range, click a row/column header to select
//   the whole row/column, drag a header (or use the toolbar) to move a whole
//   row/column, Ctrl+C / Ctrl+X / Ctrl+V for multi-cell copy & paste.
var selecting = false,
  selectStart,
  resolveColor,
  dragSource = null,
  fileName = ''

function toolButton(content, onclick) {
  return button({ type: 'button', onclick: onclick }, content)
}

function between(value, min, range) {
  return value >= min && value < min + range
}

function genArr(length, init) {
  return 's'
    .repeat(length)
    .split('')
    .map(() => duplicate(init))
}

function duplicate(obj) {
  return JSON.parse(JSON.stringify(obj))
}

function clean(table) {
  var result = duplicate(table)
  result.forEach((row) => {
    row.forEach((cell, i) => {
      if (typeof cell == 'object') {
        var keys = Object.keys(cell)
        if (keys.length == 1 && keys[0] == 'v') row[i] = cell.v
      }
    })
  })
  return result
}

// Every model cell is an object { v, bc?, fc?, rs?, cs? }. Keeping cells as
// objects means editing text is a property assignment on the object state,
// not an assignment on the array state (which would trigger lightue's splice
// and rebuild the whole <td>, dropping focus and breaking IME input).
function normalizeModel(table) {
  table.forEach((row, i) => {
    row.forEach((cell, j) => {
      if (!cell || typeof cell != 'object') table[i][j] = { v: cell == null ? '' : String(cell) }
      else if (cell.v == null) cell.v = ''
    })
  })
  return table
}

function setCell(row, i, key, value) {
  if (typeof row[i] == 'string') {
    if (key == 'v') row[i] = value
    else {
      var tmp = { v: row[i] }
      tmp[key] = value
      row[i] = tmp
    }
  } else if (typeof row[i] == 'object') row[i][key] = value
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

// A plain, td-like object shared by the clipboard exporter, the paste parser
// and the visual-matrix rebuilder. mergeManager.fill() only reads textContent,
// style.backgroundColor, style.color, rowSpan and colSpan.
function makeTd(v, bc, fc, rs, cs) {
  var text = v == null ? '' : String(v)
  return {
    v: text,
    bc: bc || '',
    fc: fc || '',
    rs: rs || 1,
    cs: cs || 1,
    textContent: text,
    style: { backgroundColor: bc || '', color: fc || '' },
    rowSpan: rs || 1,
    colSpan: cs || 1,
  }
}

function download(format) {
  var link = document.createElement('a')
  link.download = (fileName || 'table') + '.' + format
  link.type = 'text/' + format
  link.href = URL.createObjectURL(new Blob([(format == 'json' ? JSON : JSON5).stringify(clean(S.table))]))
  link.click()
}

function openFile(file) {
  var fr = new FileReader(),
    name = file.name
  fr.readAsText(file)
  fr.onload = (e) => {
    var parser = name.endsWith('.json') ? JSON : JSON5,
      result = normalizeModel(parser.parse(fr.result))
    mergeManager.load(result)
    S.table = result
    S.selected = { top: 0, left: 0, height: 1, width: 1 }
    fileName = name.split('.')[0]
  }
}

var mergeManager = {
  table: new Proxy([], {
    get: function (src, key) {
      if (src[key] == null) src[key] = []
      return src[key]
    },
  }), // false: standalone cell, 0: merge header, arr: merged cell
  isGoastCell: function (cell) {
    return cell && !cell.isHeader
  },
  splitPaste: function (top, left, height, width, tableState) {
    this.loopArea(top, left, height, width, (row, col) => {
      if (this.isGoastCell(this.table[row][col])) {
        if (this.table[row][col].rect[0] < top || this.table[row][col].rect[1] < left) {
          this.split(...this.table[row][col].rect, tableState)
        }
      }
    })
    this.split(top, left, height, width, tableState)
  },
  split: function (top, left, height, width, tableState) {
    var tableClone = duplicate(tableState.slice(top, top + height))
    this.loopArea(top, left, height, width, tableState, tableClone, (row, col, mcol) => {
      if (this.table[row][col] && this.table[row][col].isHeader) {
        if (typeof tableClone[row - top][mcol] == 'object') {
          delete tableClone[row - top][mcol].rs
          delete tableClone[row - top][mcol].cs
        }
      } else if (this.table[row][col]) tableClone[row - top].splice(mcol, 0, { v: '' })
      this.table[row][col] = false
    })
  },
  addMerge: function (top, left, height, width, tableState) {
    var newMerge = [top, left, height, width]
    tableState && this.split(...newMerge, tableState)
    var tableClone = tableState && duplicate(tableState.slice(top, top + height))
    this.loopArea(...newMerge, tableState, tableClone, (row, col, mcol, header) => {
      if (tableClone) {
        if (header) {
          setCell(tableClone[0], mcol, 'rs', height)
          setCell(tableClone[0], mcol, 'cs', width)
        } else if (!header && !this.table[row][col]) tableClone[row - top].splice(mcol, 1)
      }
      this.table[row][col] = header ? { isHeader: true, rect: newMerge } : { rect: newMerge }
    })
  },
  getVisualCol: function (row, col) {
    var result = -1
    for (; col >= 0; col--) {
      result++
      while (this.isGoastCell(this.table[row][result])) result++
    }
    return result
  },
  getModelCol: function (row, col) {
    var result = 0
    for (var i = 0; i < col; i++) {
      if (!this.isGoastCell(this.table[row][i])) result++
    }
    return result
  },
  include: function (outer, inner) {
    inner = inner && inner.rect
    if (inner) {
      if (inner[0] < outer[0]) {
        outer[2] += outer[0] - inner[0]
        outer[0] = inner[0]
      }
      if (inner[1] < outer[1]) {
        outer[3] += outer[1] - inner[1]
        outer[1] = inner[1]
      }
      if (inner[2] + inner[0] > outer[2] + outer[0]) outer[2] = inner[2] + inner[0] - outer[0]
      if (inner[3] + inner[1] > outer[3] + outer[1]) outer[3] = inner[3] + inner[1] - outer[1]
    }
  },
  getSelected: function (top0, left0, top1, left1) {
    var result = [Math.min(top0, top1), Math.min(left0, left1), Math.abs(top0 - top1) + 1, Math.abs(left0 - left1) + 1],
      lastResult = []
    while (JSON.stringify(result) != JSON.stringify(lastResult)) {
      lastResult = result.map((a) => a)
      for (var i = result[1]; i < result[1] + result[3]; i++) {
        this.include(result, this.table[result[0]][i])
        this.include(result, this.table[result[0] + result[2] - 1][i])
      }
      for (var i = result[0] + 1; i < result[0] + result[2] - 1; i++) {
        this.include(result, this.table[i][result[1]])
        this.include(result, this.table[i][result[1] + result[3] - 1])
      }
    }
    return {
      top: result[0],
      left: result[1],
      height: result[2],
      width: result[3],
    }
  },
  loopArea: function (top, left, height, width, tableState, tableClone, callback) {
    if (typeof tableState == 'function') {
      callback = tableState
      tableState = null
    }
    for (var i = 0; i < height; i++) {
      var mcol = 0
      for (var j = 0; j < left + width; j++) {
        if (between(j, left, width)) callback.call(this, top + i, j, mcol, i == 0 && j == left)
        if (!this.isGoastCell(this.table[top + i][j])) mcol++
      }
      tableClone && (tableState[top + i] = tableClone[i])
    }
  },
  addRow: function (tableState) {
    var cols = this.getCols(tableState[0])
    tableState.push(genArr(cols, { v: '' }))
  },
  getCols: function (tableStateRow) {
    return (tableStateRow || []).reduce((pre, cur) => pre + (cur.cs || 1), 0)
  },
  fill: function (top, left, tds, tableState) {
    if (tds.length) {
      var cols = tds[0].reduce((pre, cur) => pre + (cur.colSpan || 1), 0),
        colsCurrent = this.getCols(tableState[0])
      var tdsClone = tds.map((row) => row.map((cell) => cell))
      while (tableState.length < top + tds.length) {
        this.addRow(tableState)
      }
      for (var i = 0; i < left + cols - colsCurrent; i++) {
        tableState.forEach((row) => row.push({ v: '' }))
      }
      this.splitPaste(top, left, tds.length, cols, tableState)
      this.loopArea(top, left, tdsClone.length, cols, (row, col) => {
        if (this.table[row][col]) return
        var td = tdsClone[row - top].shift()
        if (td.rowSpan > 1 || td.colSpan > 1) {
          this.addMerge(row, col, td.rowSpan || 1, td.colSpan || 1, tableState)
        }
      })
      var tableClone = duplicate(tableState.slice(top, top + tds.length))
      this.loopArea(top, left, tds.length, cols, tableState, tableClone, (row, col, mcol) => {
        if (this.isGoastCell(this.table[row][col])) return
        var td = tds[row - top].shift()
        var old = tableClone[row - top][mcol]
        if (old && typeof old == 'object') {
          delete old.bc
          delete old.fc
        }
        setCell(tableClone[row - top], mcol, 'v', td.textContent)
        if (td.style.backgroundColor) setCell(tableClone[row - top], mcol, 'bc', td.style.backgroundColor)
        if (td.style.color) setCell(tableClone[row - top], mcol, 'fc', td.style.color)
      })
    }
  },
  load: function (tableData) {
    this.table.splice(0, this.table.length)
    var cols = tableData[0].reduce((pre, cur) => pre + (cur.cs || 1), 0)
    this.loopArea(0, 0, tableData.length, cols, (row, col, mcol) => {
      if (this.table[row][col]) return
      var cell = tableData[row][mcol]
      if (cell.rs > 1 || cell.cs > 1) {
        this.addMerge(row, col, cell.rs || 1, cell.cs || 1)
      }
    })
  },
}

var S = useState({
  table: genArr(16, genArr(8, { v: '' })),
  selected: {
    // based on visual pos
    top: 0,
    left: 0,
    height: 1,
    width: 1,
  },
  curColors: {
    bc: '#ffffff',
    fc: '#000000',
  },
  colorPickerVisible: false,
})

// ---- visual matrix -------------------------------------------------------
// matrix[row][col] holds a td-like object, or null for a ghost (merged-away)
// cell. Model row index == visual row index; getModelCol maps the visual column
// to the model column (ghost cells are removed from the model row).

function tableMatrix() {
  var cols = S.table.reduce(function (pre, row) {
      return Math.max(pre, mergeManager.getCols(row))
    }, 0),
    matrix = []
  for (var r = 0; r < S.table.length; r++) {
    var line = []
    for (var c = 0; c < cols; c++) {
      if (mergeManager.isGoastCell(mergeManager.table[r][c])) {
        line.push(null)
        continue
      }
      var raw = S.table[r][mergeManager.getModelCol(r, c)],
        cell = raw && typeof raw == 'object' ? raw : { v: raw }
      line.push(makeTd(cell.v, cell.bc, cell.fc, cell.rs, cell.cs))
    }
    matrix.push(line)
  }
  return matrix
}

function selectedMatrix() {
  var s = S.selected
  return tableMatrix()
    .slice(s.top, s.top + s.height)
    .map((line) => line.slice(s.left, s.left + s.width))
}

// Make a moved/copied matrix rectangular and keep only merges whose whole
// rectangle is still covered by ghosts. Broken merges degrade to plain cells.
function normalize(matrix) {
  var rows = matrix.length,
    cols = matrix.reduce((pre, line) => Math.max(pre, line.length), 0)
  if (!rows || !cols) return matrix
  matrix.forEach((line) => {
    while (line.length < cols) line.push(makeTd('', '', '', 1, 1))
  })
  for (var r = 0; r < rows; r++) {
    for (var c = 0; c < cols; c++) {
      var td = matrix[r][c]
      if (!td) continue
      td.rowSpan = Math.max(1, Math.min(td.rowSpan || 1, rows - r))
      td.colSpan = Math.max(1, Math.min(td.colSpan || 1, cols - c))
    }
  }
  for (var r = 0; r < rows; r++) {
    for (var c = 0; c < cols; c++) {
      var td = matrix[r][c]
      if (!td || (td.rowSpan == 1 && td.colSpan == 1)) continue
      var ok = true
      for (var i = r; i < r + td.rowSpan && ok; i++) {
        for (var j = c; j < c + td.colSpan; j++) {
          if (i == r && j == c) continue
          if (matrix[i][j] !== null) {
            ok = false
            break
          }
        }
      }
      if (!ok) {
        td.rowSpan = 1
        td.colSpan = 1
      }
    }
  }
  var covered = matrix.map(() => new Array(cols).fill(false))
  for (var r = 0; r < rows; r++) {
    for (var c = 0; c < cols; c++) {
      var td = matrix[r][c]
      if (!td || (td.rowSpan == 1 && td.colSpan == 1)) continue
      for (var i = r; i < r + td.rowSpan; i++) {
        for (var j = c; j < c + td.colSpan; j++) {
          if (!(i == r && j == c)) covered[i][j] = true
        }
      }
    }
  }
  for (var r = 0; r < rows; r++) {
    for (var c = 0; c < cols; c++) {
      var td = matrix[r][c]
      if (td === null && !covered[r][c]) matrix[r][c] = makeTd('', '', '', 1, 1)
      if (td) {
        td.rs = td.rowSpan
        td.cs = td.colSpan
      }
    }
  }
  return matrix
}

// Replace the whole model from a visual matrix, then rebuild the merge map.
function rebuild(matrix) {
  normalize(matrix)
  var model = matrix.map((line) =>
    line
      .filter((td) => td)
      .map((td) => {
        var cell = {}
        if (td.rs > 1) cell.rs = td.rs
        if (td.cs > 1) cell.cs = td.cs
        if (td.bc) cell.bc = td.bc
        if (td.fc) cell.fc = td.fc
        cell.v = td.v
        return cell
      })
  )
  mergeManager.load(model)
  S.table = model
}

function moveLines(lines, start, length, target, key) {
  var block = lines.slice(start, start + length),
    rest = lines.slice(0, start).concat(lines.slice(start + length)),
    t = Math.max(0, Math.min(rest.length, target > start ? target - length : target))
  if (t == start) return null
  return { lines: rest.slice(0, t).concat(block, rest.slice(t)), top: t }
}

function moveRowsTo(target) {
  var matrix = tableMatrix(),
    s = S.selected
  if (target < 0 || target > matrix.length) return
  var result = moveLines(matrix, s.top, s.height, target)
  if (!result) return
  rebuild(result.lines)
  // Replace the whole selected object: cellClass only watches the root key,
  // so a sub-property assignment would leave the highlight stale.
  S.selected = { top: result.top, left: s.left, height: s.height, width: s.width }
}

function moveColsTo(target) {
  var matrix = tableMatrix(),
    s = S.selected,
    cols = matrix[0] ? matrix[0].length : 0
  if (target < 0 || target > cols) return
  var first = moveLines(matrix[0], s.left, s.width, target)
  if (!first) return
  var out = matrix.map((line) => moveLines(line, s.left, s.width, target).lines)
  rebuild(out)
  S.selected = { top: s.top, left: first.top, height: s.height, width: s.width }
}

// ---- clipboard -----------------------------------------------------------

function selectedHtml() {
  var matrix = selectedMatrix(),
    rows = matrix.length,
    cols = matrix[0] ? matrix[0].length : 0,
    html = ['<table>']
  for (var r = 0; r < rows; r++) {
    html.push('<tr>')
    for (var c = 0; c < cols; c++) {
      var td = matrix[r][c]
      if (!td) continue
      var rs = Math.min(td.rowSpan || 1, rows - r),
        cs = Math.min(td.colSpan || 1, cols - c),
        attrs = ''
      if (rs > 1) attrs += ' rowspan="' + rs + '"'
      if (cs > 1) attrs += ' colspan="' + cs + '"'
      var styles = []
      if (td.bc) styles.push('background-color:' + td.bc)
      if (td.fc) styles.push('color:' + td.fc)
      if (styles.length) attrs += ' style="' + styles.join(';') + '"'
      html.push('<td' + attrs + '>' + escapeHtml(td.v) + '</td>')
    }
    html.push('</tr>')
  }
  html.push('</table>')
  return html.join('')
}

function selectedText() {
  return selectedMatrix()
    .map((line) =>
      line
        .map((td) => (td ? td.v.replace(/[\t\r\n]/g, ' ') : ''))
        .join('\t')
    )
    .join('\n')
}

function clearSelected() {
  var s = S.selected
  mergeManager.loopArea(s.top, s.left, s.height, s.width, function (row, col, mcol) {
    if (this.isGoastCell(this.table[row][col])) return
    setCell(S.table[row], mcol, 'v', '')
    // cell text is statically bound, so sync the DOM explicitly on cut
    var td = document.querySelector('td[data-pos="' + row + ',' + mcol + '"]')
    if (td && td.firstChild) td.firstChild.data = ''
  })
}

function handleCopy(e, cut) {
  var sel = window.getSelection && window.getSelection()
  // Editing a single cell: let the browser copy the highlighted text.
  if (sel && !sel.isCollapsed && sel.toString() && S.selected.height == 1 && S.selected.width == 1) return
  if (!e.clipboardData) return
  e.clipboardData.setData('text/html', selectedHtml())
  e.clipboardData.setData('text/plain', selectedText())
  e.preventDefault()
  if (cut) clearSelected()
}

function handlePaste(e) {
  if (!e.clipboardData) return
  e.preventDefault()
  var html = e.clipboardData.getData('text/html'),
    tds = []
  if (html) {
    var doc = new DOMParser().parseFromString(html, 'text/html'),
      pasted = doc && doc.querySelector('table')
    if (pasted) {
      tds = [...pasted.querySelectorAll('tr')].map((tr) => [...tr.querySelectorAll('td,th')])
      tds = tds.filter((row) => row.length)
    }
  }
  if (!tds.length) {
    var text = e.clipboardData.getData('text/plain')
    if (!text) return
    tds = text
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .replace(/\n$/, '')
      .split('\n')
      .map((line) => line.split('\t').map((v) => makeTd(v, '', '', 1, 1)))
  }
  if (!tds.length) return
  var s = S.selected,
    width = tds[0].reduce((pre, cur) => pre + (cur.colSpan || 1), 0)
  mergeManager.fill(s.top, s.left, tds, S.table)
  S.selected = { top: s.top, left: s.left, height: tds.length, width: width }
  endSelect()
}

// ---- selection -----------------------------------------------------------

function endSelect() {
  selecting = false
  var curData = S.table[S.selected.top][mergeManager.getModelCol(S.selected.top, S.selected.left)] || {}
  S.curColors.bc = curData.bc || '#ffffff'
  S.curColors.fc = curData.fc || '#000000'
}

function handleSelect(e, end) {
  if (selecting && e.target.dataset.visualPos) {
    var selectEnd = e.target.dataset.visualPos.split(',').map(Number),
      next = mergeManager.getSelected(...selectStart, ...selectEnd),
      cur = S.selected
    // mousemove fires far more often than the selection actually changes.
    // Writing S.selected triggers a class update on every td (plus dep
    // regathering), so skip it when the rectangle is unchanged.
    if (next.top != cur.top || next.left != cur.left || next.height != cur.height || next.width != cur.width)
      S.selected = next
    end && endSelect()
  } else if (selecting) endSelect()
}

function selectRow(i) {
  var cols = mergeManager.getCols(S.table[0])
  selecting = false
  S.selected = mergeManager.getSelected(i, 0, i, Math.max(0, cols - 1))
  endSelect()
}

function selectCol(j) {
  selecting = false
  S.selected = mergeManager.getSelected(0, j, S.table.length - 1, j)
  endSelect()
}

function headerDragProps(type, index) {
  var select = () => (type == 'row' ? selectRow(index) : selectCol(index))
  return {
    draggable: 'true',
    onmousedown: function () {
      select()
    },
    ondragstart: function (e) {
      // Keep an existing multi-row/column selection when dragging inside it.
      var s = S.selected,
        inside = type == 'row' ? between(index, s.top, s.height) : between(index, s.left, s.width)
      if (!inside) select()
      dragSource = { type: type, index: index }
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move'
        e.dataTransfer.setData('text/plain', type + ':' + index)
      }
    },
    ondragover: function (e) {
      if (!dragSource || dragSource.type != type) return
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
      e.target.classList.add('drag-over')
    },
    ondragleave: function (e) {
      e.target.classList.remove('drag-over')
    },
    ondrop: function (e) {
      if (!dragSource || dragSource.type != type) return
      e.preventDefault()
      e.stopPropagation()
      e.target.classList.remove('drag-over')
      if (type == 'row') moveRowsTo(index)
      else moveColsTo(index)
      dragSource = null
    },
  }
}

function chooseColor(input, key) {
  S.colorPickerVisible = true
  resolveColor = (c) => {
    S.colorPickerVisible = false
    c = c == 'transparent' ? '' : c
    mergeManager.loopArea(
      S.selected.top,
      S.selected.left,
      S.selected.height,
      S.selected.width,
      function (row, col, mcol) {
        if (this.isGoastCell(this.table[row][col])) return
        setCell(S.table[row], mcol, key, c)
      }
    )
    input.value = c || '#ffffff'
  }
}

function colorInput(key) {
  return input({
    type: 'color',
    $value: () => S.curColors[key],
    onchange: function (e) {
      mergeManager.loopArea(
        S.selected.top,
        S.selected.left,
        S.selected.height,
        S.selected.width,
        function (row, col, mcol) {
          if (this.isGoastCell(this.table[row][col])) return
          setCell(S.table[row], mcol, key, e.target.value)
        }
      )
    },
  })
}

function colorGroup(key) {
  return span(colorInput(key), toolButton('▼', (e) => chooseColor(e.target.previousElementSibling, key)))
}

function cellClass(i, j, cell) {
  // Read the raw target: this keeps one dependency (the "selected" key of the
  // root state) instead of one per sub-property, so replacing the selection
  // does not re-register ~1900 FinalizationRegistry entries per mousemove.
  var s = S.selected._target
  var pos1 = mergeManager.getVisualCol(i, j)
  var inX = between(pos1, s.left, s.width)
  var inY = between(i, s.top, s.height)
  var results = []
  if (inX && inY) results.push('selected')
  if (inX && i == s.top) results.push('selected-top')
  if (inY && pos1 == s.left) results.push('selected-left')
  if (inX && i + (cell.rs || 1) - 1 == s.top + s.height - 1) results.push('selected-bottom')
  if (inY && pos1 == s.left + s.width - (cell.cs || 1)) results.push('selected-right')
  return results.join(' ')
}

var colorChoices = [
  ['#ffaaaa', '#ffffaa', '#aaffaa', '#aaffff', '#aaaaff', '#ffffff'],
  ['#ff5555', '#ffff55', '#55ff55', '#55ffff', '#5555ff', '#cccccc'],
  ['#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#999999'],
  ['#aa0000', '#aaaa00', '#00aa00', '#00aaaa', '#0000aa', '#666666'],
  ['#550000', '#555500', '#005500', '#005555', '#000055', '#333333'],
  ['#220000', '#222200', '#002200', '#002222', '#000022', '#000000', 'transparent'],
]

L(
  div.root(
    {
      ondragover: (e) => {
        if (dragSource) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
      },
      ondrop: (e) => {
        if (dragSource) return
        e.preventDefault()
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
          openFile(e.dataTransfer.files[0])
        }
      },
      // A drag released outside the table still has to finish the selection.
      onmouseup: () => {
        if (selecting) endSelect()
      },
    },
    div.toolbar(
      input.open({
        type: 'file',
        accept: navigator.platform.startsWith('iP') ? null : '.json5,application/json5,.json,application/json',
        onchange: function (e) {
          openFile(this.files[0])
        },
      }),
      toolButton('新行', () => mergeManager.addRow(S.table)),
      toolButton('新列', () => S.table.forEach((row) => row.push({ v: '' }))),
      toolButton('新2行', () => {
        mergeManager.addRow(S.table)
        mergeManager.addRow(S.table)
      }),
      toolButton('新2列', () => {
        S.table.forEach((row) => row.push({ v: '' }))
        S.table.forEach((row) => row.push({ v: '' }))
      }),
      toolButton('行↑', () => moveRowsTo(S.selected.top - 1)),
      toolButton('行↓', () => moveRowsTo(S.selected.top + S.selected.height + 1)),
      toolButton('列←', () => moveColsTo(S.selected.left - 1)),
      toolButton('列→', () => moveColsTo(S.selected.left + S.selected.width + 1)),
      colorGroup('bc'),
      colorGroup('fc'),
      toolButton('合并', () => mergeManager.addMerge(S.selected.top, S.selected.left, S.selected.height, S.selected.width, S.table)),
      toolButton('分解', () => mergeManager.split(S.selected.top, S.selected.left, S.selected.height, S.selected.width, S.table)),
      toolButton('保存json', () => download('json')),
      toolButton('保存json5', () => download('json5')),
      span.tip('拖选 / Shift 点击多选 · 点行号列标选整行整列 · 拖表头或方向按钮移动 · Ctrl+C/X/V 复制粘贴')
    ),
    table(
      {
        style: () => (S.bgColor ? 'background-color:' + S.bgColor : ''),
        oninput: function (e) {
          var el = e.target,
            pos = el.dataset.pos.split(','),
            cell = S.table[pos[0]][pos[1]],
            sel = window.getSelection && window.getSelection(),
            offset = sel && sel.anchorNode ? sel.anchorOffset : 0
          // Property assignment on the object state: no array splice, so the
          // <td> and its text node stay untouched and the caret survives.
          if (cell && typeof cell == 'object') cell.v = el.textContent
          else S.table[pos[0]][pos[1]] = { v: el.textContent }
          // Fallback if a cell ever ends up as a primitive (td gets replaced).
          var cur = document.querySelector('td[data-pos="' + pos[0] + ',' + pos[1] + '"]')
          if (cur && cur !== el) {
            cur.focus()
            var node = cur.firstChild
            if (node && sel) {
              var range = document.createRange()
              range.setStart(node, Math.min(offset, node.length))
              range.collapse(true)
              sel.removeAllRanges()
              sel.addRange(range)
            }
          }
        },
        onmousedown: function (e) {
          if (!e.target.dataset.visualPos) return
          // Suppress the browser's native text selection across cells, but keep
          // the focused editable cell so copy/paste events still bubble here.
          e.preventDefault()
          e.target.focus()
          var pos = e.target.dataset.visualPos.split(',').map(Number)
          if (e.shiftKey && selectStart) {
            S.selected = mergeManager.getSelected(...selectStart, ...pos)
            selecting = false
            endSelect()
            return
          }
          selecting = true
          selectStart = pos
        },
        onmousemove: (e) => {
          if (e.buttons) handleSelect(e)
        },
        onmouseup: (e) => handleSelect(e, true),
        oncopy: (e) => handleCopy(e, false),
        oncut: (e) => handleCopy(e, true),
        onpaste: (e) => handlePaste(e),
      },
      thead(() =>
        tr.header(
          td['header-left'](),
          ...Array.from({ length: mergeManager.getCols(S.table[0]) }, (_, i) =>
            td['header-top'](headerDragProps('col', i), String.fromCharCode(65 + i))
          )
        )
      ),
      tbody(() =>
        S.table.map((row, i) =>
          tr(
            td['header-left'](headerDragProps('row', i), i + 1),
            row.map((cell, j) =>
              td(
                {
                  contenteditable: 'true',
                  dataPos: () => i + ',' + j,
                  dataVisualPos: () => i + ',' + mergeManager.getVisualCol(i, j),
                  style: () =>
                    (cell.bc ? 'background-color:' + cell.bc : '') + (cell.fc ? ';color:' + cell.fc : ''),
                  colspan: () => cell.cs,
                  rowspan: () => cell.rs,
                  class: () => cellClass(i, j, cell),
                },
                // Static text read from the raw target (no reactive dependency
                // collected by the parent ListNode's item-level watchEffect),
                // so typing never replaces the <td>. A row rebuild supplies a
                // fresh value for paste / move / open file.
                String(cell && cell._target ? (cell._target.v == null ? '' : cell._target.v) : cell)
              )
            )
          )
        )
      )
    ),
    div['color-picker'](
      { $class: { hidden: () => !S.colorPickerVisible } },
      button.close({ type: 'button', onclick: () => (S.colorPickerVisible = false) }, 'x'),
      ...colorChoices.map((row) =>
        div['colors-item'](
          ...row.map((cell) =>
            div({
              style: 'background-color:' + cell,
              onclick: () => {
                S.colorPickerVisible = false
                resolveColor(cell)
              },
            })
          )
        )
      )
    )
  )
)

document.addEventListener('mouseup', function () {
  if (selecting) endSelect()
})
