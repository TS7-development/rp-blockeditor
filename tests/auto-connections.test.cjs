const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

function loadApp() {
  const messages = [];
  const elements = new Map();
  const contentWindow = { postMessage: message => messages.push(JSON.parse(message)) };
  let listener;
  const context = vm.createContext({
    console,
    setTimeout: () => 0,
    clearTimeout: () => {},
    document: {
      getElementById(id) {
        if (!elements.has(id)) elements.set(id, { dataset: {}, addEventListener() {}, contentWindow });
        return elements.get(id);
      }
    },
    window: { addEventListener: (type, callback) => { listener = callback; } }
  });
  const html = readFileSync(join(__dirname, '../index.html'), 'utf8');
  vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1], context);
  return {
    context, messages,
    build: (...args) => JSON.parse(JSON.stringify(vm.runInContext('buildConnectionPatch', context)(...args))),
    receive: data => listener({ origin: 'https://embed.diagrams.net', source: contentWindow, data }),
    flush: () => vm.runInContext('messageQueue', context)
  };
}

const key = (page, id) => JSON.stringify([page, id]);
function vertex(id, componentType, pageId = 'page') {
  return { id, pageId, type: 'vertex', attributes: { cell: { parent: 'layer' }, data: componentType ? { componentType } : {} } };
}
function edge(id, source, target, automatic = false, pageId = 'page') {
  return { id, pageId, type: 'edge', attributes: { cell: { parent: 'layer', source, target }, data: automatic ? { autoDeviceConnection: '1' } : {} } };
}
function snapshot(...elements) { return new Map(elements.map(el => [key(el.pageId, el.id), el])); }
const device = vertex('geraet');
const flap = vertex('flap', 'klappe');
const rotating = vertex('rotating', 'drehbares-teil');

test('Verbindet beide neuen Bausteintypen mit echten Endpunktreferenzen und gewünschtem Stil', () => {
  const patch = loadApp().build(snapshot(device), snapshot(device, flap, rotating));
  assert.equal(patch.u.page.cells.i.length, 2);
  assert.deepEqual(patch.u.page.cells.i.map(el => [el.source, el.target, el.parent]), [
    ['geraet', 'flap', 'layer'], ['geraet', 'rotating', 'layer']
  ]);
  for (const connection of patch.u.page.cells.i) {
    const style = Object.fromEntries(connection.style.split(';').filter(Boolean).map(part => part.split('=')));
    assert.equal(style.edgeStyle, 'orthogonalEdgeStyle');
    assert.equal(style.rounded, '0');
    assert.equal(style.startArrow, 'none');
    assert.equal(style.endArrow, 'none');
    assert.equal(style.dashed, '0');
    assert.match(connection.geometry, /relative="1"/);
    assert.match(connection.xmlValue, /autoDeviceConnection="1"/);
  }
});

test('Ignoriert Initialstand, vorhandene Elemente und fremde Formen', () => {
  const { build } = loadApp();
  assert.equal(build(null, snapshot(device, flap)), null);
  assert.equal(build(snapshot(device, flap), snapshot(device, flap)), null);
  assert.equal(build(snapshot(device), snapshot(device, vertex('other'))), null);
});

test('Erzeugt keine zweite Kante, auch bei umgekehrter Verbindung oder kopierten Kanten', () => {
  const { build } = loadApp();
  for (const existing of [edge('e', 'geraet', 'flap'), edge('e', 'flap', 'geraet')]) {
    assert.equal(build(snapshot(device), snapshot(device, flap, existing)), null);
  }
});

test('Verbindet nur zum Gerät derselben Seite und verwendet dessen Ebene', () => {
  const { build } = loadApp();
  const otherFlap = vertex('flap', 'klappe', 'other');
  assert.equal(build(snapshot(device), snapshot(device, otherFlap)), null);
  const otherDevice = vertex('geraet', null, 'other');
  otherDevice.attributes.cell.parent = 'other-layer';
  const patch = build(snapshot(device, otherDevice), snapshot(device, otherDevice, flap, otherFlap));
  assert.equal(patch.u.page.cells.i.length, 1);
  assert.equal(patch.u.other.cells.i[0].parent, 'other-layer');
});

test('Entfernt verwaiste automatische Kanten nach Löschen oder Undo, lässt manuelle Kanten bestehen', () => {
  const { build } = loadApp();
  const automatic = edge('auto', 'geraet', 'flap', true);
  const manual = edge('manual', 'geraet', 'flap');
  const patch = build(snapshot(device, flap, automatic, manual), snapshot(device, automatic, manual));
  assert.deepEqual(patch.u.page.cells.r, ['auto']);
  assert.deepEqual(patch.u.page.cells.i, []);
});

test('Redo erzeugt wieder genau eine Verbindung und Kollisionen mit bestehenden IDs werden vermieden', () => {
  const { build } = loadApp();
  const collision = vertex('auto-device-flap');
  const patch = build(snapshot(device, collision), snapshot(device, collision, flap));
  assert.equal(patch.u.page.cells.i[0].id, 'auto-device-flap-auto');
  const restored = edge('auto-device-flap-auto', 'geraet', 'flap', true);
  assert.equal(build(snapshot(device, collision), snapshot(device, collision, flap, restored)), null);
});

test('Patch-Bestätigung fordert XML an; Export aktualisiert Hostzustand ohne Patch-Schleife', async () => {
  const app = loadApp();
  vm.runInContext(`
    createSnapshot = async xml => new Map(JSON.parse(xml).map(el => [JSON.stringify([el.pageId, el.id]), el]));
    diagramContent = async xml => JSON.parse(xml);
    reportChange = () => {};
  `, app.context);
  const initial = JSON.stringify([device]);
  const added = JSON.stringify([device, flap]);
  const connected = JSON.stringify([device, flap, edge('auto-device-flap', 'geraet', 'flap', true)]);
  await vm.runInContext('receiveXml', app.context)(initial);
  await vm.runInContext('receiveXml', app.context)(added);
  assert.equal(app.messages.length, 1);
  assert.equal(app.messages[0].action, 'patch');
  app.receive({ event: 'patch', message: { requestId: 'device-connections' } });
  await app.flush();
  assert.deepEqual(app.messages[1], { action: 'export', format: 'xml', requestId: 'device-connections' });
  app.receive({ event: 'export', xml: connected, message: { requestId: 'device-connections' } });
  await app.flush();
  assert.equal(app.messages.length, 2);
  assert.equal(vm.runInContext('latestXml', app.context), connected);
});
