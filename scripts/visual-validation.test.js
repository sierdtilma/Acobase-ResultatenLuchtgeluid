const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const ts = require("typescript");

const source = fs.readFileSync(path.join(__dirname, "../src/visual.ts"), "utf8");
const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;

function createHarness({ supportsSideways = true } = {}) {
    const frames = new Map();
    const events = [];
    const observers = [];
    const exports = {};
    let nextFrame = 0;
    const sandbox = {
        exports,
        require: () => ({}),
        CSS: { supports: () => supportsSideways },
        Error,
        performance,
        getComputedStyle: (element) => element.computedStyle,
        ResizeObserver: class {
            constructor(callback) {
                this.callback = callback;
                this.targets = [];
                this.disconnected = false;
                observers.push(this);
            }
            observe(target, options) { this.targets.push({ target, options }); }
            disconnect() { this.disconnected = true; }
        },
        document: {
            createTextNode: (text) => ({ textContent: text }),
            createElementNS: (_namespace, tagName) => ({
                ...sandbox.document.createElement(tagName),
                classList: { add() {} },
                addEventListener() {}
            }),
            createElement: (tagName) => ({
                tagName,
                style: { setProperty(name, value) { this[name] = value; } },
                children: [],
                attributes: {},
                listeners: {},
                addEventListener(name, callback) { this.listeners[name] = callback; },
                setAttribute(name, value) { this.attributes[name] = value; },
                removeAttribute(name) { delete this.attributes[name]; },
                appendChild(child) { this.children.push(child); }
            })
        },
        requestAnimationFrame: (callback) => {
            const frame = ++nextFrame;
            frames.set(frame, callback);
            return frame;
        },
        cancelAnimationFrame: (frame) => frames.delete(frame)
    };
    vm.runInNewContext(compiled, sandbox, { filename: "visual.js" });
    const visual = Object.create(exports.Visual.prototype);
    visual.renderCycle = null;
    visual.host = {
        eventService: Object.fromEntries(["renderingStarted", "renderingFinished", "renderingFailed"]
            .map((name) => [name, (options, message) => events.push({ name, options, message })])),
        fetchMoreData: () => false
    };
    visual.render = () => undefined;
    return {
        visual,
        sandbox,
        events,
        observers,
        frames,
        names: () => events.map((event) => event.name),
        flush: () => {
            const callbacks = [...frames.values()];
            frames.clear();
            callbacks.forEach((callback) => callback(0));
        }
    };
}

test("segmented data is requested only for new data updates and limit failures are retained", () => {
    const { visual } = createHarness();
    const table = { rows: [] };
    const options = {
        type: 2,
        operationKind: 0,
        viewport: { width: 800, height: 600 },
        dataViews: [{ metadata: { segment: {} }, table }]
    };
    let requestCount = 0;
    visual.host.fetchMoreData = () => { requestCount += 1; return false; };
    visual.update(options);
    assert.equal(requestCount, 1);
    assert.equal(visual.segmentLoadPending, false);
    assert.equal(visual.segmentLoadLimitReached, true);

    visual.lastUpdateOptions = options;
    visual.requestRerender();
    assert.equal(requestCount, 1, "an internal rerender must not request the same segment again");
    assert.equal(visual.segmentLoadLimitReached, true);

    const nextTable = { rows: [] };
    visual.host.fetchMoreData = () => { requestCount += 1; return true; };
    visual.update({
        ...options,
        operationKind: 1,
        dataViews: [{ metadata: { segment: {} }, table: nextTable }]
    });
    assert.equal(requestCount, 2);
    assert.equal(visual.segmentLoadPending, true);
    assert.equal(visual.segmentLoadLimitReached, false);
});

test("segmented aggregation requests successive data windows until the host marks the final segment", () => {
    const { visual } = createHarness();
    const requestSizes = [];
    const updateSegment = (rowCount, operationKind, hasMore) => {
        const currentTable = { rows: Array.from({ length: rowCount }, () => []) };
        visual.host.fetchMoreData = () => {
            requestSizes.push(currentTable.rows.length);
            return true;
        };
        visual.update({
            type: 2,
            operationKind,
            viewport: { width: 800, height: 600 },
            dataViews: [{ metadata: hasMore ? { segment: {} } : {}, table: currentTable }]
        });
    };
    updateSegment(30000, 0, true);
    assert.equal(visual.receivedSegmentCount, 1);
    updateSegment(60000, 1, true);
    updateSegment(90000, 1, true);
    updateSegment(100004, 1, false);

    assert.deepEqual(requestSizes, [30000, 60000, 90000]);
    assert.equal(visual.segmentLoadPending, false);
    assert.equal(visual.segmentLoadLimitReached, false);
    assert.equal(visual.receivedSegmentCount, 4);
    visual.lastUpdateOptions = {
        type: 2, operationKind: 1, viewport: { width: 800, height: 600 },
        dataViews: [{ metadata: {}, table: visual.lastDiagnosticTable }]
    };
    visual.requestRerender();
    assert.equal(visual.receivedSegmentCount, 4, "internal rerenders must not count as segments");
    visual.update(visual.lastUpdateOptions);
    assert.equal(visual.receivedSegmentCount, 4, "a repeated update for the same table is not a new segment");
    updateSegment(12, 0, false);
    assert.equal(visual.receivedSegmentCount, 1, "a new data query resets the segment count");
});

test("segmented loading continues when Power BI grows the same table object", () => {
    const { visual } = createHarness();
    const table = { rows: [] };
    const requestedSizes = [];
    visual.host.fetchMoreData = () => {
        requestedSizes.push(table.rows.length);
        return true;
    };
    const options = {
        type: 2, operationKind: 0, viewport: { width: 1300, height: 580 },
        dataViews: [{ metadata: { segment: {} }, table }]
    };
    for (const [index, rowCount] of [30000, 59999, 89998, 100800].entries()) {
        table.rows.length = rowCount;
        options.operationKind = index === 0 ? 0 : 1;
        options.dataViews[0].metadata = index === 3 ? {} : { segment: {} };
        visual.cachedMetingTable = table;
        visual.cachedMetingViews = [{ metingKey: "stale" }];
        visual.cachedMetingConflict = "stale";
        visual.measurementProcessingMs = 123;
        visual.update(options);
        assert.equal(requestedSizes.length, Math.min(index + 1, 3), "each growing segment must request its successor");
        assert.equal(visual.cachedMetingViews, undefined, "new host data must invalidate measurements even for a reused table");
        assert.equal(visual.cachedMetingConflict, null);
        assert.equal(visual.measurementProcessingMs, undefined);
        assert.equal(visual.receivedSegmentCount, index + 1);
        visual.lastUpdateOptions = options;
        visual.requestRerender();
        assert.equal(visual.receivedSegmentCount, index + 1);
    }
    assert.deepEqual(requestedSizes, [30000, 59999, 89998]);
    assert.equal(visual.segmentLoadPending, false);
    assert.equal(visual.segmentLoadLimitReached, false);
});

test("diagnostics show the fetch state and limit the raw preview without changing the row count", () => {
    const { visual } = createHarness();
    const strings = {
        UI_ColumnsRows: "Columns: {0}; Rows: {1}",
        UI_DebugPreview: "Showing the first {0} rows.",
        UI_DiagnosticLoading: "Loading",
        UI_DiagnosticLimit: "Incomplete",
        UI_DiagnosticComplete: "No further segment"
    };
    visual.localize = (key) => strings[key] || key;
    visual.locale = "en-US";
    visual.paneHeights = new Map();
    visual.receivedSegmentCount = 4;
    const table = { columns: [{ displayName: "Measurement" }], rows: Array.from({ length: 100004 }, (_, index) => [index]) };
    const debug = visual.renderDebugCard(table);
    assert.equal(debug.children[1].textContent, "Columns: 1; Rows: 100004 Showing the first 200 rows.");
    assert.equal(debug.children[2].children[0].children[1].children.length, 200);
    assert.equal(debug.children[2].children[0].children[1].children[199].children[0].textContent, "199");
    for (const [pending, limited, expected] of [
        [true, false, "Loading"], [false, true, "Incomplete"], [false, false, "No further segment"]
    ]) {
        visual.segmentLoadPending = pending;
        visual.segmentLoadLimitReached = limited;
        const diagnostics = visual.renderDiagnosticsCard(table);
        const values = diagnostics.card.children[1].children;
        assert.equal(values[1].textContent, "100,004");
        assert.equal(values[3].textContent, "—");
        assert.equal(values[5].textContent, "4");
        assert.equal(values[7].textContent, expected);
        assert.equal(values[9].textContent, "—");
    }
});

test("measurement pager exposes ranges and lets users jump across all pages", () => {
    const { visual } = createHarness();
    visual.localize = (key) => ({
        UI_MeasurementPages: "Measurement pages",
        UI_PreviousPage: "Previous",
        UI_NextPage: "Next",
        UI_MeasurementsRange: "Measurements {0}-{1} of {2}",
        UI_GoToPage: "Page"
    })[key];
    visual.measurementPageOffset = 4;
    visual.measurementPageIndex = 1;
    let rerenderCount = 0;
    visual.requestRerender = () => { rerenderCount += 1; };
    const content = { children: [], appendChild(child) { this.children.push(child); } };
    visual.appendMeasurementPager(content, 10);

    const pager = content.children[0];
    assert.equal(pager.attributes["aria-label"], "Measurement pages");
    assert.equal(pager.children[1].textContent, "Measurements 5-8 of 10");
    assert.equal(pager.children[2].children[0].value, "2");
    pager.children[3].listeners.click();
    assert.equal(visual.measurementPageIndex, 2);
    assert.equal(rerenderCount, 1);

    pager.children[2].children[0].value = "1";
    pager.children[2].children[0].listeners.change();
    assert.equal(visual.measurementPageIndex, 0);
    assert.equal(rerenderCount, 2);
});

test("analysis shows all measurements while report paging survives view switches", () => {
    const { visual, sandbox } = createHarness();
    delete visual.render;
    const createElement = sandbox.document.createElement;
    sandbox.document.createElement = (tagName) => {
        const element = createElement(tagName);
        const classes = new Set();
        element.classList = {
            toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name),
            contains: (name) => classes.has(name)
        };
        element.replaceChildren = () => { element.children = []; };
        return element;
    };
    const settings = createFormattingSettings();
    const table = {
        columns: [
            { displayName: "Meting", roles: { meting: true } },
            { displayName: "DnT", roles: { dnT: true } }
        ],
        rows: [["Meting 1", 42]]
    };
    const views = Array.from({ length: 10 }, (_, index) => ({
        metingKey: `Meting ${index + 1}`,
        labelParts: [{ text: `Meting ${index + 1}` }],
        measurementDetails: new Map(),
        topDetails: new Map()
    }));
    const indexes = {
        meting: [0], dnT: 1, detail: [], measurementDetails: [], topDetails: [],
        singleValues: new Map(), columnVisibility: -1
    };
    let analysis = false;
    let graphViews;
    let tableViews;
    let pager;
    visual.host.locale = "nl-NL";
    visual.container = sandbox.document.createElement("div");
    visual.formattingSettingsService = { populateFormattingSettingsModel: () => settings };
    visual.paneHeights = new Map();
    visual.measurementPageIndex = 1;
    visual.sortLabelIndex = null;
    visual.showDnTOverview = true;
    visual.showGraphSettingsPanel = false;
    visual.cachedMetingTable = table;
    visual.cachedMetingViews = views;
    visual.cachedMetingConflict = null;
    visual.getPersistedVisibility = () => ({ analysisViewActive: analysis, reportViewActive: !analysis });
    visual.applyAccessibilityTheme = () => {};
    visual.applyStyleSettings = () => {};
    visual.localize = (key) => key;
    visual.renderFooter = () => ({});
    visual.getRoleIndexes = () => indexes;
    visual.getVisibleSingleValueRoles = () => new Set();
    visual.buildMetingLabelColumnDefs = () => [{ colIndex: 0, header: "Meting" }];
    visual.refreshMeasurementDetailsTable = () => {};
    visual.appendDataLoadStatus = () => {};
    visual.renderGraphPaneWithSettings = (items) => { graphViews = items; return {}; };
    visual.renderDnTOverviewCard = (items) => { tableViews = items; return {}; };
    visual.appendResizablePane = () => {};
    visual.getAvailableGraphPlotHeight = () => 100;
    visual.getDefaultTableHeight = () => 100;
    visual.scheduleLayout = () => {};
    visual.fitInitialTableHeight = () => {};
    const appendPager = visual.appendMeasurementPager.bind(visual);
    visual.appendMeasurementPager = (content, count) => {
        appendPager(content, count);
        pager = content.children.find((child) => child.className === "rlg-measurement-pager");
    };
    const options = { viewport: { width: 800, height: 600 }, dataViews: [{ table }] };
    const assertDisplayed = (expected, offset, hasPager) => {
        visual.render(options);
        const names = (items) => Array.from(items, (item) => item.metingKey);
        assert.deepEqual(names(graphViews), expected);
        assert.deepEqual(names(tableViews), expected);
        assert.deepEqual(names(visual.measurementDetailRows), expected);
        assert.equal(visual.measurementPageOffset, offset);
        assert.equal(Boolean(pager), hasPager);
    };
    const names = views.map((view) => view.metingKey);
    assertDisplayed(names.slice(4, 8), 4, true);
    analysis = true;
    assertDisplayed(names, 0, false);
    analysis = false;
    assertDisplayed(names.slice(4, 8), 4, true);
    visual.measurementPageIndex = 99;
    assertDisplayed(names.slice(8), 8, true);
    analysis = true;
    assertDisplayed(names, 0, false);

    for (const [width, height, small] of [
        [1300, 580, false], [1299, 580, true], [1300, 579, true], [800, 300, true], [1400, 600, false]
    ]) {
        visual.container.scrollLeft = 100;
        visual.container.scrollTop = 50;
        visual.render({ ...options, viewport: { width, height } });
        assert.equal(visual.container.classList.contains("rlg-small-viewport"), small);
        assert.equal(visual.container.attributes.role, small ? "region" : undefined);
        assert.equal(visual.viewportHeight, Math.max(height, 580));
        assert.equal(visual.container.scrollLeft, 100);
        assert.equal(visual.container.scrollTop, 50);
    }

    let debugPane;
    visual.debugTableVisible = true;
    visual.receivedSegmentCount = 1;
    visual.measurementProcessingMs = 18;
    visual.appendResizablePane = (_target, key, pane) => { if (key === "debug") debugPane = pane; };
    visual.localize = (key) => key === "UI_DiagnosticMilliseconds" ? "{0} ms" : key;
    visual.render(options);
    assert.equal(debugPane.children[0].className, "rlg-table-card rlg-debug-card");
    const diagnostics = debugPane.children[1].children[1].children;
    assert.equal(diagnostics[1].textContent, "1");
    assert.equal(diagnostics[3].textContent, "10", "diagnostics count all recognized measurements, not the current report page");
    assert.equal(diagnostics[9].textContent, "18 ms");
});

test("results initially stay within half the layout height in both views", () => {
    const { visual } = createHarness();
    visual.formattingSettings = createFormattingSettings();
    visual.viewportHeight = 600;
    visual.analysisViewActive = true;
    assert.equal(visual.getDefaultTableHeight(100), 300);
    assert.ok(visual.getDefaultTableHeight(1) < 300);

    visual.showDnTOverview = true;
    visual.paneHeights = new Map();
    visual.container = { querySelector: () => ({}) };
    visual.scheduleLayout = (callback) => callback();
    visual.getMeasuredTableHeight = () => 2000;
    visual.requestRerender = () => {};
    visual.fitInitialTableHeight();
    assert.equal(visual.paneHeights.get("table"), 300);

    visual.analysisViewActive = false;
    assert.equal(visual.getDefaultTableHeight(100), 300);
});

test("results expansion, fitting, dragging and viewport changes respect the height limit", () => {
    const { visual, sandbox } = createHarness();
    const createElement = sandbox.document.createElement;
    sandbox.document.createElement = (tagName) => ({
        ...createElement(tagName), dataset: {}, classList: { add() {}, remove() {} }
    });
    const listeners = {};
    sandbox.document.addEventListener = (name, callback) => { listeners[name] = callback; };
    visual.formattingSettings = createFormattingSettings();
    visual.viewportHeight = 600;
    visual.paneHeights = new Map();
    visual.expandedMetingKeys = new Set(["measurement"]);
    visual.localize = (key) => key;
    visual.appendHtmlRichText = (node, text) => { node.textContent = text; };
    visual.scheduleLayout = () => {};
    visual.requestRerender = () => {};
    visual.getMeasuredTableHeight = () => 2000;
    const previews = [];
    visual.applyPanePreview = (key, height) => previews.push([key, height]);
    const card = visual.renderDnTOverviewCard([], [], -1, [], []);
    assert.equal(card.style.maxHeight, "300px");
    const wrap = card.children[1];
    wrap.querySelector = () => ({});
    card.children[0].children[1].listeners.click();
    assert.equal(visual.paneHeights.get("table"), 300, "expand button is capped");
    card.children[0].children[2].listeners.click();
    assert.equal(visual.paneHeights.get("table"), 300, "closing detail rows cannot grow the pane");
    assert.equal(visual.expandedMetingKeys.size, 0);
    const graph = { key: "graph", defaultHeight: 400 };
    const table = { key: "table", defaultHeight: 200 };
    const divider = visual.renderPaneDivider(graph, table);
    divider.nextElementSibling = { querySelector: () => wrap };
    divider.listeners.dblclick();
    assert.equal(visual.paneHeights.get("table"), 300, "double-click fitting is capped");
    visual.paneHeights.set("table", 200);
    visual.getRenderedPaneHeight = () => 2000;
    visual.resizePanesByKeyboard(graph, table, -2000);
    assert.equal(visual.paneHeights.get("table"), 300, "keyboard resize is capped");
    visual.paneHeights.set("table", 200);
    divider.listeners.mousedown({ preventDefault() {}, clientY: 0 });
    listeners.mousemove({ clientY: -2000 });
    assert.deepEqual(previews.at(-1), ["table", 300], "mouse resize preview is capped");
    visual.viewportHeight = 800;
    visual.setResizablePaneHeight("table", 2000);
    assert.equal(visual.getPaneHeight("table", 120), 400);
    visual.viewportHeight = 600;
    assert.equal(visual.getPaneHeight("table", 120), 300, "stored heights are capped after a host resize");
});

test("results height control stops offering expansion at the maximum frame height", () => {
    const { visual, sandbox } = createHarness();
    visual.viewportHeight = 600;
    visual.localize = (key) => key;
    let viewportHeight = 160;
    let contentHeight = 2000;
    visual.getTableViewportHeight = () => viewportHeight;
    visual.getMeasuredTableHeight = () => contentHeight;
    const wrap = { parentElement: { getBoundingClientRect: () => ({ height: viewportHeight + 40 }) } };
    const table = { querySelector: () => null };
    const heightButton = sandbox.document.createElement("button");
    heightButton.classList = { toggle() {} };
    const collapseButton = {};
    visual.updateTableHeightControls(heightButton, collapseButton, wrap, table);
    assert.equal(heightButton.hidden, false);
    assert.equal(heightButton.title, "UI_ExpandTable");
    viewportHeight = 260;
    visual.updateTableHeightControls(heightButton, collapseButton, wrap, table);
    assert.equal(heightButton.hidden, true, "title and borders count towards the 300px maximum");
    contentHeight = 80;
    visual.updateTableHeightControls(heightButton, collapseButton, wrap, table);
    assert.equal(heightButton.hidden, false);
    assert.equal(heightButton.title, "UI_CollapseTable");
});

test("streaming aggregation retains all 100,004 measurements across the 30,000-row boundary", () => {
    const { visual } = createHarness();
    visual.createMetricValueFormatter = () => null;
    const rows = Array.from({ length: 100004 }, (_, index) => [`Meting ${index}`, "125", 40 + index % 30]);
    const table = {
        columns: [
            { displayName: "Meting", roles: { meting: true } },
            { displayName: "Frequentie", roles: { frequency: true } },
            { displayName: "DnT", roles: { dnT: true } }
        ],
        rows
    };
    const indexes = {
        meting: [0],
        frequency: 1,
        dnT: 2,
        singleValues: new Map([["dnTA", -1], ["dnTAKVerblijfsruimte", -1], ["dnTAKVerblijfsgebied", -1]]),
        detail: [],
        measurementDetails: [],
        topDetails: [],
        warning: []
    };
    const rowDefinitions = [{ role: "dnT", label: "DnT", selector: (row) => row.dnT }];
    const { views, conflictError } = visual.buildMetingViews(
        table,
        visual.parseRows(table, indexes),
        rowDefinitions,
        [{ colIndex: 0, header: "Meting", colorSourceColIndex: null }],
        [0]
    );

    assert.equal(conflictError, null);
    assert.equal(views.length, 100004);
    for (const index of [29999, 30000, 99999, 100003]) {
        assert.equal(views[index].metingKey, `Meting ${index}`);
        assert.equal(views[index].matrix.get("dnT||125"), String(40 + index % 30));
    }
});

test("streaming aggregation preserves row resolution and reports conflicting measurement fields", () => {
    const { visual } = createHarness();
    const table = { columns: [{ displayName: "Naam" }, { displayName: "Gebouw" }, { displayName: "Gebied" }] };
    const makeRow = (frequency, dnT, area = "Noord", dnTA = "", detail = "", warning = "") => ({
        sourceIndex: 0,
        metingValues: new Map([[0, "M1"], [1, "A"], [2, area]]),
        frequency,
        dnT,
        singleValues: new Map([["dnTA", dnTA]]),
        detailValues: new Map([[3, ""]]),
        measurementDetailValues: new Map([[4, detail]]),
        topDetailValues: new Map([[5, detail === "" ? "" : "true"]]),
        warningValues: new Map([[6, warning]])
    });
    const definitions = [{ role: "dnT", label: "DnT", selector: (row) => row.dnT }];
    const labels = [
        { colIndex: 0, header: "Naam", colorSourceColIndex: null },
        { colIndex: 1, header: "Gebouw", colorSourceColIndex: null },
        { colIndex: 2, header: "Gebied", colorSourceColIndex: null }
    ];
    const rows = [
        makeRow("125", "41", "Noord", "", "", "controle"),
        makeRow("250", "42", "Noord", "60", "geluidsisolatie", "controle"),
        makeRow("125", "43", "Noord", "61", "geluidsisolatie", "controle")
    ];
    const result = visual.buildMetingViews(table, rows, definitions, labels, [0, 1, 2]);
    assert.equal(result.conflictError, null);
    assert.equal(result.views.length, 1);
    const [measurement] = result.views;
    assert.deepEqual(Array.from(measurement.frequencies), ["125", "250"]);
    assert.equal(measurement.matrix.get("dnT||125"), "43", "the last value for a duplicate frequency wins");
    assert.equal(measurement.singleValues.get("dnTA"), "60", "the first non-empty single value wins");
    assert.equal(measurement.measurementDetails.get(4), "geluidsisolatie");
    assert.deepEqual(Array.from(measurement.warnings), ["controle"]);
    assert.equal(measurement.labelParts[2].text, "Noord");

    const conflict = visual.buildMetingViews(
        table,
        [...rows, makeRow("500", "44", "Zuid")],
        definitions,
        labels,
        [0, 1, 2]
    );
    assert.match(conflict.conflictError, /meerdere waarden voor "Gebied"/);
    assert.equal(conflict.views.length, 0);
});

test("empty rendering completes with the original update options", () => {
    const harness = createHarness();
    const options = { viewport: { width: 800, height: 600 } };
    harness.visual.update(options);
    assert.deepEqual(harness.names(), ["renderingStarted", "renderingFinished"]);
    harness.events.forEach((event) => assert.equal(event.options, options));
});

test("report tables have an explicit width fitting the four-measurement panel", () => {
    const { visual } = createHarness();
    visual.appendHtmlRichText = (element, text) => { element.textContent = text; };
    visual.getFrequenciesInDataOrder = () => [];
    visual.getFrequencyGroupTitle = () => "DnT";
    visual.isSingleValueRoleAvailable = () => false;
    for (const [frequencyWidth, measurementCount, borderWidth, panelVisible] of [
        [45, 4, 1, true],
        [55, 4, 3, true],
        [45, 2, 0, false]
    ]) {
        visual.formattingSettings = {
            reportSpacingCard: {
                frequencyColumnWidth: { value: frequencyWidth },
                measurementColumnWidth: { value: 62 }
            },
            reportLinesCard: { verticalWidth: { value: borderWidth } },
            windowLinesCard: { showBorders: { value: panelVisible }, width: { value: 2 } },
            reportTitleCard: { titleText: { value: "Meetresultaten" } },
            reportTextCard: { firstColumnHeader: { value: "" } }
        };
        visual.localize = () => "Frequentie";
        const views = Array.from({ length: measurementCount }, () => ({ frequencies: [], labelParts: [] }));
        const card = visual.renderReportTable(views, { role: "DnT", label: "DnT" });
        const table = card.children.find((child) => child.tagName === "table");
        const tableWidth = parseFloat(table.style.width);
        const panelContentWidth = visual.getFourMeasurementReportWidth() - (panelVisible ? 4 : 0);
        assert.ok(Number.isFinite(tableWidth), "fixed table layout requires an explicit pixel width");
        assert.equal(table.children[0].children[0].children.length, measurementCount + 1);
        if (measurementCount === 4) assert.equal(tableWidth, panelContentWidth);
        else assert.ok(tableWidth < panelContentWidth, "fewer measurements retain their configured column widths");
    }
});

test("report results use visible-row rounding independently of frequency decimals", () => {
    const { visual } = createHarness();
    const allRoles = ["dnTA", "dnTAKVerblijfsruimte", "dnTAKVerblijfsgebied"];
    visual.appendHtmlRichText = (element, text) => { element.textContent = text; };
    visual.getFrequenciesInDataOrder = () => ["125"];
    visual.getFrequencyGroupTitle = () => "DnT";
    visual.getSingleValueRoleLabel = (role, fallback) => fallback;
    visual.formattingSettings = {
        reportSpacingCard: { frequencyColumnWidth: { value: 45 }, measurementColumnWidth: { value: 62 } },
        reportLinesCard: { verticalWidth: { value: 1 } },
        reportTitleCard: { titleText: { value: "Meetresultaten" } },
        reportTextCard: { decimals: { value: 2 }, firstColumnHeader: { value: "" } }
    };
    visual.localize = (key) => key;
    const view = {
        frequencies: ["125"], labelParts: [],
        matrix: new Map([[visual.buildRowFrequencyKey("dnT", "125"), "43,165"]]),
        singleValues: new Map([["dnTA", "60,25"], ["dnTAKVerblijfsruimte", "57,95"], ["dnTAKVerblijfsgebied", "57,5"]])
    };
    const emptyView = { ...view, matrix: new Map(), singleValues: new Map() };
    for (const [available, visible, expected] of [
        [allRoles, ["dnTA"], ["60"]],
        [allRoles, allRoles, ["60,3", "58,0", "58"]],
        [allRoles, ["dnTA", "dnTAKVerblijfsruimte"], ["60,3", "58,0"]],
        [allRoles, ["dnTA", "dnTAKVerblijfsgebied"], ["60,3", "58"]],
        [["dnTA"], allRoles, ["60"]]
    ]) {
        visual.lastUpdateOptions = { dataViews: [{ table: { columns: available.map((role) => ({ roles: { [role]: true } })) } }] };
        visual.visibleSingleValueRoles = new Set(visible);
        for (const locale of ["nl-NL", "en-US"]) {
            visual.locale = locale;
            for (const decimals of [0, 2]) {
                visual.formattingSettings.reportTextCard.decimals.value = decimals;
                const card = visual.renderReportTable([view, emptyView], { role: "dnT", label: "DnT" });
                const rows = card.children[1].children[1].children;
                const summaries = rows.filter((row) => row.className.startsWith("rlg-report-table-summary"));
                assert.deepEqual(summaries.map((row) => row.children[1].textContent),
                    expected.map((value) => locale === "en-US" ? value.replace(",", ".") : value));
                assert.ok(summaries.every((row) => row.children[2].textContent === ""));
                const frequencyRow = rows.find((row) => row.children[0].textContent === "125");
                assert.equal(frequencyRow.children[1].textContent, decimals === 0 ? "43" : locale === "en-US" ? "43.17" : "43,17");
            }
        }
    }
});

function createFormattingSettings() {
    const settingsSource = fs.readFileSync(path.join(__dirname, "../src/settings.ts"), "utf8");
    const settingsCompiled = ts.transpileModule(settingsSource, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
    }).outputText;
    class Setting {
        constructor(options) { Object.assign(this, options); }
    }
    const exports = {};
    vm.runInNewContext(settingsCompiled, {
        exports,
        require: () => ({
            formattingSettings: new Proxy({}, { get: () => Setting }),
            default: { visuals: { AlignmentGroupMode: { Horizonal: 0 }, ValidatorType: { Min: 0, Max: 1 } } }
        })
    });
    return new exports.VisualFormattingSettingsModel();
}

test("one window border setting controls the shared border and report width", () => {
    const { visual } = createHarness();
    const settings = createFormattingSettings();
    const borders = settings.windowLinesCard;
    const properties = JSON.parse(fs.readFileSync(path.join(__dirname, "../capabilities.json"), "utf8")).objects.windowLines.properties;
    assert.deepEqual(Array.from(borders.slices, (slice) => slice.name), [
        "reportWindowLineVisible", "reportWindowLineColor", "reportWindowLineWidth"
    ]);
    assert.equal(properties[borders.showBorders.name].type.bool, true);
    assert.equal(properties[borders.color.name].type.fill.solid.color, true);
    assert.equal(properties[borders.width.name].type.numeric, true);

    visual.formattingSettings = settings;
    const styles = {};
    visual.container = { style: { setProperty: (name, value) => { styles[name] = value; } } };
    const tableWidth = visual.getReportTableWidth(4);
    borders.color.value.value = "#123456";
    borders.width.value = 3;
    visual.applyStyleSettings();
    assert.equal(styles["--rlg-window-border"], "3px solid #123456");
    assert.equal(visual.getFourMeasurementReportWidth(), tableWidth + 6);
    borders.showBorders.value = false;
    visual.applyStyleSettings();
    assert.equal(styles["--rlg-window-border"], "0 solid transparent");
    assert.equal(visual.getFourMeasurementReportWidth(), tableWidth);
    borders.showBorders.value = true;
    borders.width.value = 0;
    visual.applyStyleSettings();
    assert.equal(styles["--rlg-window-border"], "0px solid #123456");
    assert.equal(visual.getFourMeasurementReportWidth(), tableWidth);
});

test("report decimals are separate from row styles while all row formatting remains available", () => {
    const settings = createFormattingSettings();
    const card = settings.reportFormattingCard;
    const columnGroup = card.groups.find((group) => group.name === "reportColumn");
    const frequencyGroup = card.groups.find((group) => group.name === "reportText");
    assert.ok(frequencyGroup.slices.includes(settings.reportTextCard.decimals));
    assert.ok(!columnGroup.slices.some((slice) => slice.name.endsWith("Decimals")));
    for (const row of card.selectedRow.items) {
        card.selectedRow.value = row;
        card.onPreProcess();
        const style = settings.reportSummaryCard[row.value] || settings.reportTextCard[row.value];
        assert.ok(style.slices.every((slice) => columnGroup.slices.includes(slice) && slice.visible));
    }
});

test("report window dimensions are optional and persisted in their own formatting group", () => {
    const { visual } = createHarness();
    const settings = createFormattingSettings();
    const group = settings.reportFormattingCard.groups.find((item) => item.name === "reportWindow");
    const properties = JSON.parse(fs.readFileSync(path.join(__dirname, "../capabilities.json"), "utf8")).objects.reportStyle.properties;
    assert.ok(group.slices.includes(settings.reportWindowCard.width));
    assert.ok(group.slices.includes(settings.reportWindowCard.height));
    assert.equal(properties.reportWindowWidth.type.numeric, true);
    assert.equal(properties.reportWindowHeight.type.numeric, true);
    assert.equal(properties.reportFirstColumnHeader.type.text, true);
    visual.formattingSettings = settings;
    visual.showTopPanel = false;
    visual.showReportTable = true;
    visual.showGraphPlaceholder = false;
    visual.localize = (key) => key;
    visual.renderReportTable = () => ({});
    const renderPanel = () => visual.renderGraphPaneWithSettings([], undefined).children[0].children[0].children[0];
    let panel = renderPanel();
    assert.equal(panel.style.width, `${visual.getFourMeasurementReportWidth()}px`);
    assert.equal(panel.style.height, undefined);
    settings.reportWindowCard.width.value = 240;
    settings.reportWindowCard.height.value = 300;
    panel = renderPanel();
    assert.equal(panel.style.width, "240px");
    assert.equal(panel.style.height, "300px");
    settings.reportWindowCard.width.value = 0;
    panel = renderPanel();
    assert.equal(panel.style.width, `${visual.getFourMeasurementReportWidth()}px`);
    assert.equal(panel.style.height, "300px");
});

test("report headers use independent first-column and bound DnT names with rich text", () => {
    const { visual } = createHarness();
    visual.formattingSettings = createFormattingSettings();
    visual.localize = (key) => key === "Format_Frequency" ? "Frequentie" : key;
    visual.visibleSingleValueRoles = new Set();
    visual.isSingleValueRoleAvailable = () => false;
    const view = { frequencies: [], labelParts: [], matrix: new Map() };
    const renderHeaders = (label) => {
        const table = visual.renderReportTable([view, view], { role: "dnT", label }).children[1];
        const rows = table.children[0].children;
        return [rows[0].children[0], ...rows[1].children];
    };
    let headers = renderHeaders("D<sub>nT</sub><sup>1</sup>");
    assert.equal(headers[0].children[0].textContent, "Frequentie");
    for (const header of headers.slice(1)) {
        assert.deepEqual(header.children.map((part) => [part.tagName, part.textContent]), [
            ["span", "D"], ["sub", "nT"], ["sup", "1"]
        ]);
    }
    visual.formattingSettings.reportTextCard.firstColumnHeader.value = "f<sub>m</sub>";
    headers = renderHeaders("LnT");
    assert.deepEqual(headers[0].children.map((part) => [part.tagName, part.textContent]), [["span", "f"], ["sub", "m"]]);
    assert.ok(headers.slice(1).every((header) => header.children[0].textContent === "LnT"));
});

test("top-panel booleans show checkmarks and hide independently without shifting other columns", () => {
    const { visual } = createHarness();
    visual.formattingSettings = createFormattingSettings();
    visual.visibleSingleValueRoles = new Set();
    visual.localize = (key) => key;
    visual.appendHtmlRichText = (element, text) => { element.textContent = text; };
    visual.createMetricValueFormatter = () => null;
    const table = {
        columns: [
            { displayName: "Meting" },
            { displayName: "Vloer", roles: { topDetails: true }, type: { bool: true } },
            { displayName: "Tekst", roles: { topDetails: true }, type: { text: true } },
            { displayName: "Plafond", roles: { topDetails: true }, type: { bool: true } },
            { displayName: "Aantal", roles: { topDetails: true }, type: { numeric: true } },
            { displayName: "Frequentie" },
            { displayName: "DnT" }
        ],
        rows: [["1", false, "true", true, 0, "125", 43.16], ["2", false, "false", false, 0, "125", 44.16]]
    };
    visual.lastUpdateOptions = { dataViews: [{ table }] };
    const parsed = Array.from(visual.parseRows(table, {
        meting: [0], frequency: 5, dnT: 6, topDetails: [1, 2, 3, 4],
        detail: [], measurementDetails: [], warning: [], singleValues: new Map()
    }));
    const views = parsed.map((row) => ({
        metingKey: row.metingValues.get(0),
        labelParts: [{ header: "Omschrijving", text: "Studio" }],
        topDetails: row.topDetailValues
    }));
    const render = () => {
        const result = visual.renderTopMeasurementsTable(views);
        const headers = result.children[0].children[0].children;
        const rows = result.children[1].children.map((row) => row.children);
        rows.forEach((cells) => assert.deepEqual(cells.map((cell) => cell.className), headers.map((header) => header.className)));
        return { headers, rows };
    };
    let result = render();
    assert.equal(result.headers.length, 6);
    assert.equal(result.rows[0][2].textContent, "");
    assert.equal(result.rows[0][2].attributes["aria-label"], "UI_False");
    assert.equal(result.rows[0][3].textContent, "true");
    assert.equal(result.rows[0][4].textContent, "\u2713");
    assert.equal(result.rows[0][4].attributes["aria-label"], "UI_True");
    assert.equal(result.rows[1][4].textContent, "");
    assert.equal(result.rows[0][5].textContent, "0");

    const styles = visual.formattingSettings.topWindowColumnsCard.styles;
    for (const key of ["detail0", "detail1", "detail2", "detail3"]) styles[key].hideWhenAllFalse.value = true;
    result = render();
    assert.deepEqual(result.headers.slice(2).map((header) => header.textContent), ["Tekst", "Plafond", "Aantal"]);
    assert.equal(result.headers[3].className, "rlg-top-column-detail2");
    assert.equal(result.rows[0][3].textContent, "\u2713");

    views[0].topDetails.set(3, "false");
    result = render();
    assert.deepEqual(result.headers.slice(2).map((header) => header.textContent), ["Tekst", "Aantal"]);
    views[1].topDetails.set(1, "true");
    result = render();
    assert.equal(result.headers[2].textContent, "Vloer");
    assert.equal(result.rows[1][2].textContent, "\u2713");

    views.forEach((view) => view.topDetails.set(1, ""));
    visual.visibleSingleValueRoles.add("info");
    result = render();
    assert.deepEqual(result.headers.map((header) => header.textContent),
        ["Format_Measurement", "Format_Description", "Format_Explanation", "Tekst", "Aantal"]);
});

test("the hide-all-false toggle is shown only for the selected boolean top column", () => {
    const card = createFormattingSettings().topWindowColumnsCard;
    const capabilities = JSON.parse(fs.readFileSync(path.join(__dirname, "../capabilities.json"), "utf8"));
    card.detailColumnNames = ["Vloer", "Omschrijving", "Plafond"];
    card.booleanDetailColumnIndexes = new Set([0, 2]);
    card.styles.detail0.hideWhenAllFalse.value = true;
    for (const key of ["detail0", "detail1", "detail2", "measurement"]) {
        card.selectedColumn.value = { value: key };
        card.onPreProcess();
        for (const detail of ["detail0", "detail1", "detail2"]) {
            assert.equal(card.styles[detail].hideWhenAllFalse.visible, detail === key && detail !== "detail1");
        }
        assert.equal(card.styles[key].fontControl.visible, true);
        assert.equal(card.styles[key].headerAngle.visible, true);
        assert.equal(capabilities.objects.topWindowColumns.properties[card.styles[key].headerAngle.name].type.numeric, true);
    }
    assert.equal(card.styles.detail0.hideWhenAllFalse.value, true);
    assert.equal(card.styles.detail2.hideWhenAllFalse.value, false);
});

test("top header wrap and vertical alignment settings persist for every selectable column", () => {
    const card = createFormattingSettings().topWindowColumnsCard;
    const properties = JSON.parse(fs.readFileSync(path.join(__dirname, "../capabilities.json"), "utf8")).objects.topWindowColumns.properties;
    card.detailColumnNames = Array.from({ length: 10 }, (_, index) => `Detail ${index}`);
    for (const [key, style] of Object.entries(card.styles)) {
        assert.equal(properties[style.headerWrap.name].type.bool, true);
        assert.equal(properties[style.headerWrapWidth.name].type.numeric, true);
        assert.deepEqual(properties[style.headerVerticalAlignment.name].type.enumeration.map((item) => item.value), ["auto", "top", "middle", "bottom"]);
        assert.equal(style.headerWrap.value, false);
        assert.equal(style.headerVerticalAlignment.value.value, "auto");
        card.selectedColumn.value = { value: key };
        card.onPreProcess();
        assert.equal(style.headerWrap.visible, true);
        assert.equal(style.headerVerticalAlignment.visible, true);
        assert.equal(style.headerWrapWidth.visible, false);
        style.headerWrap.value = true;
        card.onPreProcess();
        assert.equal(style.headerWrapWidth.visible, true);
    }
});

test("top header wrapping and vertical alignment are scoped to the original header column", () => {
    const harness = createHarness();
    const { visual } = harness;
    visual.formattingSettings = createFormattingSettings();
    visual.visibleSingleValueRoles = new Set();
    visual.localize = (key) => key;
    visual.lastUpdateOptions = { dataViews: [{ table: { columns: [
        { displayName: "Verborgen", roles: { topDetails: true }, type: { bool: true } },
        { displayName: "Lange kop<sup>2</sup>", roles: { topDetails: true }, type: { bool: true } }
    ] } }] };
    const styles = visual.formattingSettings.topWindowColumnsCard.styles;
    styles.detail0.hideWhenAllFalse.value = true;
    styles.detail1.headerWrap.value = true;
    styles.detail1.headerWrapWidth.value = 70;
    styles.detail1.headerVerticalAlignment.value = { value: "top" };
    const view = { metingKey: "1", labelParts: [], topDetails: new Map([[0, "false"], [1, "true"]]) };
    for (const angle of [0, 45, 90]) {
        styles.detail1.headerAngle.value = angle;
        const table = visual.renderTopMeasurementsTable([view]);
        const header = table.children[0].children[0].children[2];
        const cell = table.children[1].children[0].children[2];
        assert.equal(header.style.verticalAlign, "top");
        assert.equal(cell.style.verticalAlign, undefined);
        assert.equal(cell.textContent, "\u2713");
        const wrapper = header.children[0];
        const text = angle === 0 ? wrapper : wrapper.children[0];
        assert.ok(text.className.includes("rlg-top-header-wrapped"));
        assert.equal(angle === 90 ? text.style.maxHeight : text.style.maxWidth, "70px");
        assert.deepEqual(text.children.map((part) => [part.tagName, part.textContent]), [["span", "Lange kop"], ["sup", "2"]]);
        if (angle > 0) {
            header.isConnected = true;
            header.computedStyle = { textDecoration: "none" };
            text.offsetWidth = angle === 90 ? 30 : 70;
            text.offsetHeight = angle === 90 ? 70 : 30;
            harness.flush();
            assert.equal(wrapper.style.visibility, "visible");
        }
    }
});

test("wrapped rotated header lines follow vertical alignment independently of cell alignment", () => {
    for (const supportsSideways of [true, false]) {
        const { visual } = createHarness({ supportsSideways });
        visual.formattingSettings = createFormattingSettings();
        visual.visibleSingleValueRoles = new Set();
        visual.localize = (key) => key;
        visual.lastUpdateOptions = { dataViews: [{ table: { columns: [
            { displayName: "Volume ontvangstruimte", roles: { topDetails: true }, type: { numeric: true } }
        ] } }] };
        const style = visual.formattingSettings.topWindowColumnsCard.styles.detail0;
        style.alignment.value = "center";
        style.headerWrap.value = true;
        const views = [{ metingKey: "1", labelParts: [], topDetails: new Map([[0, "71.5"]]) }];
        for (const angle of [0, 45, 90]) for (const [alignment, expected] of [
            ["auto", undefined], ["bottom", "start"], ["middle", "center"], ["top", "end"]
        ]) {
            style.headerAngle.value = angle;
            style.headerVerticalAlignment.value = { value: alignment };
            const table = visual.renderTopMeasurementsTable(views);
            const header = table.children[0].children[0].children[2];
            const value = table.children[1].children[0].children[2];
            const text = angle === 0 ? header.children[0] : header.children[0].children[0];
            assert.equal(text.style.textAlign, angle === 0 ? undefined : expected);
            assert.equal(header.style.verticalAlign, alignment === "auto" ? undefined : alignment);
            assert.equal(value.style.textAlign, undefined);
            assert.equal(value.textContent, "71.5");
        }
    }
});

test("measurement-detail booleans hide independently and retain column formatting", () => {
    const { visual } = createHarness();
    visual.formattingSettings = createFormattingSettings();
    visual.localize = (key) => key;
    visual.locale = "nl-NL";
    visual.appendHtmlRichText = (element, text) => { element.textContent = text; };
    visual.measurementDetailColumns = [
        { colIndex: 5, label: "Vloer", source: { type: { bool: true }, roles: { topDetails: true } } },
        { colIndex: 8, label: "Tekst", source: { type: { text: true } } },
        { colIndex: 2, label: "Plafond", source: { type: { bool: true }, roles: { measurementDetails: true } } },
        { colIndex: 11, label: "Aantal", source: { type: { numeric: true } } }
    ];
    visual.measurementDetailRows = [
        { description: "Studio 1", values: new Map([[5, "false"], [8, "true"], [2, "true"], [11, "12.345"]]) },
        { description: "Studio 2", values: new Map([[5, "false"], [8, "false"], [2, "false"], [11, "0"]]) }
    ];
    const styles = visual.formattingSettings.extraDataValuesCard.styles;
    styles.detail1.fontSize.value = 17;
    styles.detail2.color.value.value = "#00cc00";
    styles.detail3.decimals.value = 2;
    visual.formattingSettings.extraDataHeadersCard.styles.detail1.backgroundColor.value.value = "#112233";
    visual.formattingSettings.topWindowColumnsCard.styles.detail0.hideWhenAllFalse.value = true;
    const render = () => {
        const table = visual.renderMeasurementDetailsTable().children[0];
        const headers = table.children[0].children[0].children;
        const rows = table.children[1].children.map((row) => row.children);
        assert.ok(rows.every((row) => row.length === headers.length));
        return { headers, rows };
    };
    let result = render();
    assert.equal(result.headers.length, 5);
    assert.equal(result.rows[0][1].textContent, "");
    assert.equal(result.rows[0][1].attributes["aria-label"], "UI_False");
    assert.equal(result.rows[0][2].textContent, "true");
    assert.equal(result.rows[0][3].textContent, "\u2713");
    assert.equal(result.rows[0][3].attributes["aria-label"], "UI_True");
    assert.equal(result.rows[1][3].textContent, "");
    assert.equal(result.rows[0][4].textContent, "12,35");

    for (const key of ["detail0", "detail1", "detail2", "detail3"]) styles[key].hideWhenAllFalse.value = true;
    result = render();
    assert.deepEqual(result.headers.map((header) => header.textContent), ["Format_Description", "Tekst", "Plafond", "Aantal"]);
    assert.equal(result.rows[0][1].style.fontSize, "17px");
    assert.equal(result.headers[1].style.backgroundColor, "#112233");
    assert.equal(result.rows[0][2].style.color, "#00cc00");
    assert.equal(result.rows[0][3].textContent, "12,35");
    assert.equal(result.rows[1][3].textContent, "0,00");
    visual.measurementDetailRows[0].values.set(2, "");
    result = render();
    assert.deepEqual(result.headers.map((header) => header.textContent), ["Format_Description", "Tekst", "Aantal"]);
    visual.measurementDetailRows[1].values.set(5, "true");
    result = render();
    assert.equal(result.headers[1].textContent, "Vloer");
    assert.equal(result.rows[1][1].textContent, "\u2713");
    styles.detail2.hideWhenAllFalse.value = false;
    result = render();
    assert.ok(result.headers.some((header) => header.textContent === "Plafond"));
});

test("measurement-detail hide toggles are scoped to boolean values and registered for persistence", () => {
    const settings = createFormattingSettings();
    const card = settings.extraDataValuesCard;
    const capabilities = JSON.parse(fs.readFileSync(path.join(__dirname, "../capabilities.json"), "utf8"));
    card.columnNames = ["Vloer", "Aantal", "Plafond"];
    card.booleanColumnIndexes = new Set([0, 2]);
    card.styles.detail0.hideWhenAllFalse.value = true;
    for (const key of ["detail0", "detail1", "detail2", "description"]) {
        card.selectedColumn.value = { value: key };
        card.onPreProcess();
        for (const detail of ["detail0", "detail1", "detail2"]) {
            const style = card.styles[detail];
            assert.equal(style.hideWhenAllFalse.visible, detail === key && detail !== "detail1");
            assert.equal(style.decimals.visible, detail === key && detail === "detail1");
            assert.equal(capabilities.objects.extraDataFormatting.properties[style.hideWhenAllFalse.name].type.bool, true);
            assert.equal(settings.extraDataHeadersCard.styles[detail].hideWhenAllFalse, undefined);
        }
        assert.equal(card.styles[key].fontControl.visible, true);
    }
    assert.equal(card.styles.description.hideWhenAllFalse, undefined);
    assert.equal(card.styles.detail0.hideWhenAllFalse.value, true);
    assert.equal(card.styles.detail2.hideWhenAllFalse.value, false);
});

test("both description columns adapt to text without a reserved width or shortening", () => {
    const { visual } = createHarness();
    visual.formattingSettings = createFormattingSettings();
    visual.visibleSingleValueRoles = new Set();
    visual.localize = () => "Omschrijving";
    visual.appendHtmlRichText = (element, text) => { element.textContent = text; };
    visual.locale = "nl-NL";
    visual.lastUpdateOptions = { dataViews: [{ table: { columns: [] } }] };
    visual.measurementDetailColumns = [{ colIndex: 0, label: "Waarde", source: { type: { text: true } } }];
    for (const text of ["Kort", "W".repeat(50)]) {
        const top = visual.renderTopMeasurementsTable([{
            metingKey: "1", labelParts: [{ header: "Omschrijving", text }], topDetails: new Map()
        }]);
        visual.measurementDetailRows = [{ description: text, values: new Map([[0, "test"]]) }];
        const details = visual.renderMeasurementDetailsTable().children[0];
        assert.equal(top.style["--rlg-description-column-width"], undefined);
        assert.equal(details.style["--rlg-description-column-width"], undefined);
        assert.equal(top.children[1].children[0].children[1].textContent, text);
        assert.equal(details.children[1].children[0].children[0].textContent, text);
    }
});

test("top-header rotation reserves space at the requested angle without rotating values", () => {
    const harness = createHarness();
    const { visual } = harness;
    visual.formattingSettings = createFormattingSettings();
    visual.visibleSingleValueRoles = new Set();
    visual.localize = (key) => key;
    visual.appendHtmlRichText = (element, text) => { element.textContent = text; };
    visual.lastUpdateOptions = { dataViews: [{ table: { columns: [
        { displayName: "Verborgen", roles: { topDetails: true }, type: { bool: true } },
        { displayName: "Plafond", roles: { topDetails: true }, type: { bool: true } }
    ] } }] };
    visual.formattingSettings.topWindowColumnsCard.styles.detail0.hideWhenAllFalse.value = true;
    const views = [{ metingKey: "1", labelParts: [], topDetails: new Map([[0, "false"], [1, "true"]]) }];
    for (const [inputAngle, angle] of [[-10, 0], [0, 0], [45, 45], [90, 90], [120, 90]]) {
        visual.formattingSettings.topWindowColumnsCard.styles.detail1.headerAngle.value = inputAngle;
        const table = visual.renderTopMeasurementsTable(views);
        const headers = table.children[0].children[0].children;
        assert.equal(headers.length, 3);
        const header = headers[2];
        assert.ok(header.className.startsWith("rlg-top-column-detail1"));
        const value = table.children[1].children[0].children[2];
        assert.equal(value.textContent, "\u2713");
        assert.equal(value.style.transform, undefined);
        if (angle === 0) {
            assert.equal(header.textContent, "Plafond");
            assert.equal(header.children.length, 0);
            assert.equal(harness.frames.size, 0);
            continue;
        }
        header.isConnected = true;
        header.computedStyle = { textDecoration: "underline" };
        const bounds = header.children[0];
        const label = bounds.children[0];
        label.offsetWidth = angle === 90 ? 14 : 120;
        label.offsetHeight = angle === 90 ? 120 : 14;
        assert.equal(label.textContent, "Plafond");
        if (angle === 90) {
            assert.ok(label.className.includes("rlg-top-header-vertical"));
            assert.equal(label.style.transform, undefined, "90-degree text must not be rasterized through a CSS transform");
        } else {
            assert.equal(label.style.transform, `translate(-50%, -50%) rotate(${-angle}deg)`);
        }
        harness.flush();
        assert.equal(bounds.style.visibility, "visible");
        assert.equal(label.style.textDecoration, "underline");
        if (angle === 45) {
            assert.equal(bounds.style.width, "97px");
            assert.equal(bounds.style.height, "97px");
        } else {
            assert.equal(bounds.style.width, "16px");
            assert.equal(bounds.style.height, "122px");
        }
    }
});

test("90-degree headers retain a rotated fallback without native sideways text support", () => {
    const harness = createHarness({ supportsSideways: false });
    const header = {
        className: "",
        isConnected: true,
        computedStyle: { textDecoration: "none" },
        appendChild(child) { this.child = child; }
    };
    harness.visual.appendHtmlRichText = (element, text) => { element.textContent = text; };
    harness.visual.renderRotatedTopHeader(header, "Ontvangst m\u00b3", 90);
    const bounds = header.child;
    const label = bounds.children[0];
    label.offsetWidth = 120;
    label.offsetHeight = 14;
    harness.flush();
    assert.equal(label.textContent, "Ontvangst m\u00b3");
    assert.equal(label.style.transform, "translate(-50%, -50%) rotate(-90deg)");
    assert.ok(!label.className.includes("rlg-top-header-vertical"));
    assert.ok(parseFloat(bounds.style.width) <= 17);
    assert.ok(parseFloat(bounds.style.height) >= 122);
    assert.equal(bounds.style.visibility, "visible");
});

test("octave frequency domains include intermediate thirds and respect the selected boundaries", () => {
    const { visual } = createHarness();
    const octaves = [125, 250, 500, 1000, 2000];
    const thirds = [125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000];
    visual.graphFrequencyMode = "available";
    assert.deepEqual(Array.from(visual.getGraphFrequencyDomain(octaves)), thirds);
    visual.graphFrequencyMode = "extended";
    assert.deepEqual(Array.from(visual.getGraphFrequencyDomain(octaves)), [100, ...thirds, 2500]);
    visual.graphFrequencyMode = "custom";
    visual.graphFrequencyStart = 1000;
    visual.graphFrequencyEnd = 250;
    assert.deepEqual(Array.from(visual.getGraphFrequencyDomain(octaves)), [250, 315, 400, 500, 630, 800, 1000]);
    assert.deepEqual(Array.from(visual.getGraphFrequencyDomain([])), []);
});

test("octave graphs keep the full third-band grid and dimensions without creating measured points", () => {
    const { visual } = createHarness();
    visual.formattingSettings = createFormattingSettings();
    visual.host.colorPalette = { getColor: () => ({ value: "#123456" }), isHighContrast: false };
    visual.selectedGraphSeries = new Set();
    visual.graphFrequencyStart = 100;
    visual.graphFrequencyEnd = 3150;
    visual.localize = (key) => key;
    visual.getGraphDrawingHeight = () => 500;
    visual.getMeasurementSelectionId = () => ({});
    visual.bindContextMenu = () => undefined;
    visual.bindKeyboardActivation = () => undefined;
    const octaves = [125, 250, 500, 1000, 2000];
    const thirds = [125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000];
    const render = (measured) => {
        const view = {
            metingKey: "1",
            labelParts: [],
            frequencies: thirds.map(String),
            matrix: new Map(measured.map((hz) => [`dnT||${hz}`, String(40 + Math.log2(hz / 125) * 5)]))
        };
        const panel = visual.renderGraph([view], { role: "dnT" });
        return panel.children[0].children[0];
    };
    for (const mode of ["available", "extended", "custom"]) {
        visual.graphFrequencyMode = mode;
        const octaveGraph = render(octaves);
        const thirdGraph = render(thirds);
        assert.deepEqual(octaveGraph.attributes, thirdGraph.attributes, `${mode}: SVG dimensions must not depend on missing measurements`);
        const grid = (svg) => svg.children.filter((child) => child.tagName === "line").map((line) => line.attributes);
        assert.deepEqual(grid(octaveGraph), grid(thirdGraph), `${mode}: all intermediate grid lines must remain visible`);
        const octavePoints = octaveGraph.children.filter((child) => child.tagName === "circle");
        const thirdPoints = thirdGraph.children.filter((child) => child.tagName === "circle");
        assert.equal(octavePoints.length, 5);
        assert.equal(thirdPoints.length, 13);
        for (const [index, point] of octavePoints.entries()) {
            assert.equal(point.attributes.cx, thirdPoints[index * 3].attributes.cx);
            assert.equal(point.attributes.cy, thirdPoints[index * 3].attributes.cy);
        }
        const path = octaveGraph.children.find((child) => child.attributes["data-series-index"] === "0");
        assert.equal(path.attributes.d.match(/[ML]/g).length, 5);
    }
});

test("vertical graph padding is automatic only when following the report table", () => {
    const { visual } = createHarness();
    visual.localize = (key) => key;
    visual.formattingSettings = {
        graphPaddingCard: {
            topPadding: { value: 35 }, bottomPadding: { value: 70 },
            leftPadding: { value: 9 }, rightPadding: { value: 17 }
        }
    };
    for (const [reportView, showTable] of [[true, true], [false, true], [false, false], [true, false]]) {
        visual.reportViewActive = reportView;
        visual.showReportTable = showTable;
        const panel = visual.renderGraph([], undefined);
        assert.equal(panel.style["--rlg-graph-padding-top"], reportView && showTable ? "0px" : "35px");
        assert.equal(panel.style["--rlg-graph-padding-bottom"], reportView && showTable ? "0px" : "70px");
        assert.equal(panel.style["--rlg-graph-padding-left"], "9px");
        assert.equal(panel.style["--rlg-graph-padding-right"], "17px");
        assert.equal(panel.className.includes("rlg-report-graph-card"), reportView && showTable);
    }
});

test("measurement tooltips use the Power BI host with values and selection identity", () => {
    const { visual } = createHarness();
    const listeners = {};
    const calls = [];
    visual.host.tooltipService = {
        show: (value) => calls.push({ type: "show", value }),
        hide: (value) => calls.push({ type: "hide", value })
    };
    const identity = { key: "measurement" };
    const element = { addEventListener: (type, callback) => { listeners[type] = callback; } };
    visual.bindMeasurementTooltip(element, {
        metingKey: "1",
        selectionId: identity,
        labelParts: [{ header: "Omschrijving", text: "Meting 1" }]
    }, [{ displayName: "Frequentie", value: "125 Hz" }, { displayName: "DnT", value: "36,52" }]);
    listeners.mouseenter({ clientX: 12, clientY: 34 });
    assert.equal(calls[0].value.identities[0], identity);
    assert.deepEqual(Array.from(calls[0].value.coordinates), [12, 34]);
    assert.deepEqual(Array.from(calls[0].value.dataItems, (item) => [item.displayName, item.value]), [
        ["Omschrijving", "Meting 1"], ["Frequentie", "125 Hz"], ["DnT", "36,52"]
    ]);
    listeners.mouseleave();
    assert.equal(calls[1].type, "hide");
    assert.equal(calls[1].value.immediately, true);
});

test("report graph follows later table and container size changes without clipping its frame", () => {
    const { visual, observers } = createHarness();
    visual.reportViewActive = true;
    const report = { offsetWidth: 361, computedStyle: { marginLeft: "0", marginRight: "8px", height: "600px" } };
    const chart = { style: {} };
    const settings = { hidden: false, offsetWidth: 36 };
    const ancestors = {
        ".rlg-graph-pane": { clientWidth: 800 },
        ".rlg-graph-content-row": { querySelector: () => report },
        ".rlg-workspace": { querySelector: () => settings }
    };
    const panel = {
        isConnected: true, style: {}, parentElement: chart,
        closest: (selector) => ancestors[selector]
    };
    visual.observeReportGraphLayout(panel);
    assert.equal(observers.length, 1);
    assert.deepEqual(observers[0].targets.map(({ target }) => target), [ancestors[".rlg-graph-pane"], ancestors[".rlg-graph-content-row"], report, settings]);
    for (const [tableHeight, paneWidth] of [[600, 800], [420.5, 700]]) {
        report.computedStyle.height = `${tableHeight}px`;
        ancestors[".rlg-graph-pane"].clientWidth = paneWidth;
        observers[0].callback();
        assert.equal(chart.style.height, `${tableHeight}px`);
        assert.equal(chart.style.maxHeight, "100%");
        assert.equal(chart.style.alignSelf, "flex-start");
        assert.equal(panel.style.height, "100%");
        assert.equal(chart.style.width, `${paneWidth - 361 - 8 - 36}px`);
        assert.equal(chart.style.flex, "0 0 auto");
    }
});

test("analysis graph retains height fitting even when a report table is visible", () => {
    const { visual } = createHarness();
    visual.reportViewActive = false;
    const report = { offsetWidth: 300, offsetHeight: 650, computedStyle: { marginLeft: "0", marginRight: "0" } };
    const chart = { style: {} };
    const ancestors = {
        ".rlg-graph-pane": { clientWidth: 700 },
        ".rlg-graph-content-row": { querySelector: () => report }
    };
    const panel = {
        isConnected: true, style: {}, parentElement: chart,
        closest: (selector) => ancestors[selector],
        getBoundingClientRect: () => ({ width: 500, height: 400 })
    };
    visual.fitGraphHeightToAvailableWidth(panel, 1);
    assert.equal(panel.style.height, "320px");
    assert.equal(panel.style.alignSelf, "flex-start");
    assert.equal(chart.style.width, undefined);
});

test("report rendering waits for a height check after the other layout callbacks", () => {
    const harness = createHarness();
    const { visual } = harness;
    visual.reportViewActive = true;
    visual.showReportTable = true;
    visual.showTopPanel = false;
    visual.showGraphPlaceholder = true;
    visual.formattingSettings = { reportWindowCard: { width: { value: 250 }, height: { value: 0 } } };
    visual.localize = (key) => key;
    visual.renderReportTable = () => ({});
    visual.renderGraph = () => ({});
    visual.observeReportGraphLayout = () => undefined;
    let checks = 0;
    visual.fitGraphHeightToAvailableWidth = () => { checks += 1; };
    visual.render = () => visual.renderGraphPaneWithSettings([], undefined);
    visual.update({});
    harness.flush();
    assert.equal(checks, 1);
    assert.deepEqual(harness.names(), ["renderingStarted"]);
    harness.flush();
    assert.equal(checks, 2);
    assert.deepEqual(harness.names(), ["renderingStarted", "renderingFinished"]);
});

test("render completion waits for nested layout frames", () => {
    const harness = createHarness();
    harness.visual.render = () => harness.visual.scheduleLayout(() => {
        harness.visual.scheduleLayout(() => undefined);
    });
    harness.visual.update({});
    assert.deepEqual(harness.names(), ["renderingStarted"]);
    harness.flush();
    assert.deepEqual(harness.names(), ["renderingStarted"]);
    harness.flush();
    assert.deepEqual(harness.names(), ["renderingStarted", "renderingFinished"]);
});

for (const asynchronous of [false, true]) {
    test(`${asynchronous ? "layout" : "synchronous"} failure cancels pending frames`, () => {
        const harness = createHarness();
        const fail = () => { throw new Error("render failed"); };
        harness.visual.render = () => {
            harness.visual.scheduleLayout(() => undefined);
            if (asynchronous) {
                harness.visual.scheduleLayout(fail);
            } else {
                fail();
            }
        };
        harness.visual.update({});
        if (asynchronous) harness.flush();
        assert.deepEqual(harness.names(), ["renderingStarted", "renderingFailed"]);
        assert.equal(harness.events[1].message, "render failed");
        assert.equal(harness.frames.size, 0);
    });
}

test("a newer update cancels stale layout work", () => {
    const harness = createHarness();
    let staleLayoutRan = false;
    harness.visual.render = () => harness.visual.scheduleLayout(() => { staleLayoutRan = true; });
    harness.visual.update({});
    harness.visual.render = () => undefined;
    harness.visual.update({});
    harness.flush();
    assert.equal(staleLayoutRan, false);
    assert.deepEqual(harness.names(), ["renderingStarted", "renderingFailed", "renderingStarted", "renderingFinished"]);
});

test("destroy cancels rendering and detaches the outside-click handler", () => {
    const harness = createHarness();
    let detached = false;
    let removed = false;
    harness.visual.detachSettingsOutsideClickHandler = () => { detached = true; };
    harness.visual.container = { remove: () => { removed = true; } };
    let disconnected = false;
    harness.visual.reportGraphResizeObserver = { disconnect: () => { disconnected = true; } };
    harness.visual.render = () => harness.visual.scheduleLayout(() => undefined);
    harness.visual.update({});
    harness.visual.destroy();
    assert.equal(harness.frames.size, 0);
    assert.equal(detached, true);
    assert.equal(removed, true);
    assert.equal(disconnected, true);
    assert.deepEqual(harness.names(), ["renderingStarted", "renderingFailed"]);
});

for (const dataPoint of [false, true]) {
    test(`context menu supports ${dataPoint ? "data points" : "empty space"}`, () => {
        const harness = createHarness();
        const selectionId = { key: "measurement-1" };
        let listener;
        let actual;
        let prevented = false;
        let stopped = false;
        const element = { addEventListener: (name, callback) => { assert.equal(name, "contextmenu"); listener = callback; } };
        harness.visual.selectionManager = { showContextMenu: (identity, position) => { actual = { identity, position }; } };
        harness.visual.bindContextMenu(element, dataPoint ? selectionId : undefined);
        listener({ clientX: 25, clientY: 50, preventDefault: () => { prevented = true; }, stopPropagation: () => { stopped = true; } });
        assert.equal(prevented, true);
        assert.equal(stopped, true);
        assert.equal(actual.position.x, 25);
        assert.equal(actual.position.y, 50);
        if (dataPoint) assert.equal(actual.identity, selectionId);
        else assert.equal(Object.keys(actual.identity).length, 0);
    });
}

test("selection is disabled when the host disallows interactions", () => {
    const harness = createHarness();
    harness.visual.host.hostCapabilities = { allowInteractions: false };
    harness.visual.selectedGraphSeries = new Set();
    harness.visual.toggleGraphSeries("measurement-1", {}, false);
    assert.equal(harness.visual.selectedGraphSeries.size, 0);
});

test("keyboard activation accepts Enter and Space and ignores other keys", () => {
    const harness = createHarness();
    const listeners = {};
    const element = { addEventListener: (name, callback) => { listeners[name] = callback; } };
    const activated = [];
    harness.visual.bindKeyboardActivation(element, (event) => activated.push(event.key));
    for (const key of ["Enter", " ", "ArrowDown"]) {
        let prevented = false;
        listeners.keydown({ key, preventDefault: () => { prevented = true; } });
        assert.equal(prevented, key !== "ArrowDown");
    }
    assert.deepEqual(activated, ["Enter", " "]);
});

test("all UI and field-role localization keys exist in both supported locales", () => {
    const english = JSON.parse(fs.readFileSync(path.join(__dirname, "../stringResources/en-US/resources.resjson"), "utf8"));
    const dutch = JSON.parse(fs.readFileSync(path.join(__dirname, "../stringResources/nl-NL/resources.resjson"), "utf8"));
    const capabilities = JSON.parse(fs.readFileSync(path.join(__dirname, "../capabilities.json"), "utf8"));
    const uiKeys = [...source.matchAll(/localize\(\s*"([^"]+)"/g)].map((match) => match[1]);
    const formattingKeys = [...source.matchAll(/"[^"]+":\s*"(Format_[^"]+)"/g)].map((match) => match[1]);
    const roleKeys = capabilities.dataRoles.map((role) => role.displayNameKey);
    const missing = [...new Set([...uiKeys, ...formattingKeys, ...roleKeys])].filter((key) => !(key in english) || !(key in dutch));
    assert.deepEqual(missing, []);
    assert.deepEqual(Object.keys(english).sort(), Object.keys(dutch).sort());
});

test("all fixed formatting display names are covered by the localization mapping", () => {
    const settingsSource = fs.readFileSync(path.join(__dirname, "../src/settings.ts"), "utf8");
    const displayNames = [...settingsSource.matchAll(/displayName\s*[:=]\s*"([^"]+)"/g)].map((match) => match[1]);
    const mappings = new Set([...source.matchAll(/"([^"]+)":\s*"Format_[^"]+"/g)].map((match) => match[1]));
    const missing = [...new Set(displayNames)].filter((name) => !mappings.has(name) && !/^Detail \d+$/.test(name));
    assert.deepEqual(missing, []);
});

test("formatting labels receive Power BI localization keys", () => {
    const harness = createHarness();
    const group = { displayName: "Titel", slices: [{ displayName: "Tekstkleur" }] };
    const model = { cards: [{ displayName: "Algemeen", groups: [group] }] };
    group.parent = model;
    harness.visual.localizationManager = { getDisplayName: (key) => key };
    harness.visual.formattingSettings = model;
    harness.visual.localizeFormattingLabels();
    assert.equal(model.cards[0].displayNameKey, "Format_General");
    assert.equal(group.displayNameKey, "Format_Title");
    assert.equal(group.slices[0].displayNameKey, "Format_FontColor");
});

test("high-contrast theme uses the Power BI host palette", () => {
    const harness = createHarness();
    const classes = new Set();
    const properties = {};
    harness.visual.container = {
        classList: {
            toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name)
        },
        style: { setProperty: (name, value) => { properties[name] = value; } }
    };
    harness.visual.host.colorPalette = {
        isHighContrast: true,
        foreground: { value: "#ffffff" },
        background: { value: "#000000" },
        foregroundSelected: { value: "#ffff00" }
    };
    harness.visual.applyAccessibilityTheme();
    assert.equal(classes.has("rlg-high-contrast"), true);
    assert.equal(properties["--rlg-hc-foreground"], "#ffffff");
    assert.equal(properties["--rlg-hc-background"], "#000000");
    assert.equal(properties["--rlg-hc-selected"], "#ffff00");
});

test("keyboard pane resizing respects pane minimums and preserves total height", () => {
    const harness = createHarness();
    const heights = new Map([["table", 200], ["debug", 200]]);
    harness.visual.getPaneHeight = (key) => heights.get(key);
    harness.visual.getMinimumPaneHeight = () => 120;
    harness.visual.getRenderedPaneHeight = () => 400;
    harness.visual.setResizablePaneHeight = (key, height) => heights.set(key, height);

    harness.visual.resizePanesByKeyboard({ key: "table", defaultHeight: 200 }, { key: "debug", defaultHeight: 200 }, 10);
    assert.equal(heights.get("table"), 210);
    assert.equal(heights.get("debug"), 190);

    heights.set("table", 120);
    heights.set("debug", 280);
    harness.visual.resizePanesByKeyboard({ key: "table", defaultHeight: 120 }, { key: "debug", defaultHeight: 280 }, -40);
    assert.equal(heights.get("table"), 120);
    assert.equal(heights.get("debug"), 280);
});

test("rich text renders untrusted markup as text and only creates sub/sup elements", () => {
    const harness = createHarness();
    const parent = { children: [], appendChild(child) { this.children.push(child); } };
    harness.visual.appendHtmlRichText(parent, '<img src=x onerror=alert(1)>Dn<sub>T</sub><sup>2</sup><script>alert(1)</script>');
    assert.deepEqual(parent.children.map((child) => child.tagName), ["span", "sub", "sup", "span"]);
    assert.equal(parent.children[0].textContent, '<img src=x onerror=alert(1)>Dn');
    assert.equal(parent.children[3].textContent, '<script>alert(1)</script>');
});

test("patched braces preserves expansion and rejects excessive nesting", () => {
    const braces = require("braces");
    assert.deepEqual(braces.expand("{a,b}"), ["a", "b"]);
    const nested = "{".repeat(1000) + "a,b" + "}".repeat(1000);
    for (const operation of [braces, braces.parse, braces.expand]) {
        assert.throws(() => operation(nested), /exceeds max depth/);
    }
});

test("sockjs can use the patched uuid CommonJS API", () => {
    const { createRequire } = require("node:module");
    const sockjsRequire = createRequire(require.resolve("sockjs/package.json"));
    const uuid = sockjsRequire("uuid");
    assert.match(uuid.v4(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});