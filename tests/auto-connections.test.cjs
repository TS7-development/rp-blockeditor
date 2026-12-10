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
    console: { error() {} }, setTimeout: () => 0, clearTimeout() {},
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
    build: state => JSON.parse(JSON.stringify(vm.runInContext('buildConnectionPatch', context)(state))),
    receive: data => listener({ origin: 'https://embed.diagrams.net', source: contentWindow, data }),
    flush: () => vm.runInContext('messageQueue', context)
  };
}

const key = (page, id) => JSON.stringify([page, id]);
function vertex(id, componentType, pageId = 'page') {
  return { id, pageId, type: 'vertex', attributes: { cell: { parent: 'layer' }, data: componentType ? { componentType } : {} } };
}
function edge(id, source, target, automatic = false, pageId = 'page') {
  return { id, pageId, type: 'edge', style: { dashed: '0', startArrow: 'none', endArrow: 'none' }, rawStyle: 'dashed=0;startArrow=none;endArrow=none;', attributes: { cell: { parent: 'layer', source, target }, data: automatic ? { autoDeviceConnection: '1' } : {} } };
}
function snapshot(...elements) { return new Map(elements.map(el => [key(el.pageId, el.id), el])); }
const device = vertex('geraet');
const flap = vertex('flap', 'klappe');
const rotating = vertex('rotating', 'drehbares-teil');

for (const component of [flap, rotating]) {
  for (const [scenario, source, target] of [
    ['vom Gerät gelöst', undefined, component.id],
    ['von der Komponente gelöst', 'geraet', undefined],
    ['an beiden Enden gelöst', undefined, undefined],
    ['auf ein anderes Element umgesteckt', 'geraet', 'other']
  ]) {
    test(`${component.attributes.data.componentType}: Verbindung wird ${scenario} ersetzt`, () => {
      const broken = edge('broken', source, target, true);
      const patch = loadApp().build(snapshot(device, component, vertex('other'), broken));
      assert.equal(patch.u.page.cells.i.length, 1);
      assert.equal(patch.u.page.cells.i[0].source, 'geraet');
      assert.equal(patch.u.page.cells.i[0].target, component.id);
      assert.deepEqual(patch.u.page.cells.r, ['broken']);
    });
  }
  test(`${component.attributes.data.componentType}: Gelöschte oder bisher fehlende Kante wird neu angelegt`, () => {
    const patch = loadApp().build(snapshot(device, component));
    assert.equal(patch.u.page.cells.i.length, 1);
    assert.equal(patch.u.page.cells.i[0].target, component.id);
  });
}

test('Prüft alle bestehenden Komponenten gleichzeitig und behält den gewünschten Kantenstil', () => {
  const patch = loadApp().build(snapshot(device, flap, rotating));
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

test('Behält intakte Verbindungen, auch nach Verschieben und bei umgekehrter Richtung', () => {
  const { build } = loadApp();
  for (const existing of [edge('e', 'geraet', 'flap', true), edge('e', 'flap', 'geraet', true), edge('e', 'flap', 'geraet')]) {
    assert.equal(build(snapshot(device, flap, existing)), null);
    const moved = { ...flap, position: { x: 700, y: 200 } };
    assert.equal(build(snapshot(device, moved, existing)), null);
  }
});

test('Eine optisch anliegende Kante mit bloßem Endpunkt genügt nicht', () => {
  const detached = edge('manual', 'geraet', undefined);
  detached.geometry = { children: [{ tag: 'mxPoint', attributes: { x: '10', y: '10', as: 'targetPoint' } }] };
  const patch = loadApp().build(snapshot(device, flap, detached));
  assert.equal(patch.u.page.cells.i[0].target, 'flap');
  assert.deepEqual(patch.u.page.cells.r, []);
});

test('Erkennt auch ältere Komponenten ohne componentType und ignoriert fremde Formen', () => {
  const { build } = loadApp();
  const legacy = vertex('legacy');
  legacy.attributes.data.DisplayText = 'Drehbares Teil';
  assert.equal(build(snapshot(device, legacy)).u.page.cells.i[0].target, 'legacy');
  assert.equal(build(snapshot(device, legacy, edge('legacy-link', 'legacy', 'geraet', true))), null);
  assert.equal(build(snapshot(device, vertex('other'))), null);
});

test('Verbindet ausschließlich zum Gerät derselben Seite und verwendet dessen Ebene', () => {
  const { build } = loadApp();
  const otherFlap = vertex('flap', 'klappe', 'other');
  assert.equal(build(snapshot(device, otherFlap)), null);
  const otherDevice = vertex('geraet', null, 'other');
  otherDevice.attributes.cell.parent = 'other-layer';
  const patch = build(snapshot(device, otherDevice, flap, otherFlap));
  assert.equal(patch.u.page.cells.i.length, 1);
  assert.equal(patch.u.other.cells.i[0].parent, 'other-layer');
});

test('Entfernt nur verwaiste automatische Kanten nach Löschen der Komponente oder Undo', () => {
  const automatic = edge('auto', 'geraet', 'flap', true);
  const manual = edge('manual', 'geraet', 'flap');
  const patch = loadApp().build(snapshot(device, automatic, manual));
  assert.deepEqual(patch.u.page.cells.r, ['auto']);
  assert.deepEqual(patch.u.page.cells.i, []);
});

test('Vermeidet ID-Kollisionen beim Ersetzen einer abgedockten Kante', () => {
  const collision = edge('auto-device-flap', 'geraet', undefined, true);
  const patch = loadApp().build(snapshot(device, flap, collision));
  assert.equal(patch.u.page.cells.i[0].id, 'auto-device-flap-auto');
  assert.deepEqual(patch.u.page.cells.r, ['auto-device-flap']);
});

function prepareSyncApp() {
  const app = loadApp();
  vm.runInContext(`
    createSnapshot = async xml => new Map(JSON.parse(xml).map(el => [JSON.stringify([el.pageId, el.id]), el]));
    diagramContent = async xml => JSON.parse(xml);
    reportChange = () => {};
  `, app.context);
  app.update = elements => vm.runInContext('receiveXml', app.context)(JSON.stringify(elements));
  app.export = async (elements, requestId = 'device-connections') => {
    app.receive({ event: 'export', xml: JSON.stringify(elements), message: { requestId } });
    await app.flush();
  };
  return app;
}

test('Mehrere Autosaves ohne Bestätigung erzeugen nur einen Reparatur-Patch', async () => {
  const app = prepareSyncApp();
  await app.update([device, flap]);
  await app.update([device, flap]);
  await app.update([device, flap, rotating]);
  assert.equal(app.messages.length, 1);
  app.receive({ event: 'patch', message: { requestId: 'device-connections' } });
  await app.flush();
  assert.deepEqual(app.messages[1], { action: 'export', format: 'xml', requestId: 'device-connections' });
  // Die Antwort enthält die erste Reparatur und einen währenddessen hinzugefügten Baustein.
  await app.export([device, flap, rotating, edge('auto-device-flap', 'geraet', 'flap', true)]);
  assert.equal(app.messages.length, 3);
  assert.equal(app.messages[2].patch.u.page.cells.i.length, 1);
  assert.equal(app.messages[2].patch.u.page.cells.i[0].target, 'rotating');
});

test('Eine vollständige XML-Bestätigung beendet die Reparatur ohne Endlosschleife', async () => {
  const app = prepareSyncApp();
  const connected = [device, flap, edge('auto-device-flap', 'geraet', 'flap', true)];
  await app.update([device, flap]);
  await app.export(connected);
  await app.update(connected);
  assert.equal(app.messages.length, 1);
  assert.equal(vm.runInContext('latestXml', app.context), JSON.stringify(connected));
});

test('Die initiale XML-Abfrage hebt keine laufende Reparatursperre auf', async () => {
  const app = prepareSyncApp();
  await app.update([device, flap]);
  await app.export([device, flap], 'initial-connections');
  assert.equal(app.messages.length, 1);
});

test('Nach Reparaturfehler wird ein späterer Stand erneut geprüft', async () => {
  const app = prepareSyncApp();
  await app.update([device, flap]);
  app.receive({ event: 'patch', error: 'Fehler beim Einfügen', message: { requestId: 'device-connections' } });
  await app.flush();
  await app.update([device, flap]);
  assert.equal(app.messages.length, 2);
});

test('Prüft vorhandene unverbundene Komponenten erst nach dem Laden des Editors', async () => {
  const app = prepareSyncApp();
  vm.runInContext(`latestXml = ${JSON.stringify(JSON.stringify([device, flap]))}`, app.context);
  app.receive({ event: 'init' });
  await app.flush();
  assert.equal(app.messages.length, 1);
  assert.equal(app.messages[0].action, 'load');
  app.receive({ event: 'load' });
  await app.flush();
  assert.deepEqual(app.messages[1], { action: 'export', format: 'xml', requestId: 'initial-connections' });
  await app.export([device, flap], 'initial-connections');
  assert.equal(app.messages[2].action, 'patch');
  assert.equal(app.messages[2].patch.u.page.cells.i[0].target, 'flap');
});

for (const component of [flap, rotating]) {
  const other = component === flap ? rotating : flap;
  for (const [source, target] of [[other.id, component.id], [component.id, other.id]]) {
    test(`Entfernt umgesteckte automatische Kante ${source} -> ${target} und stellt nur die fehlende Geräteverbindung her`, () => {
      const app = loadApp();
      const invalid = edge('rerouted', source, target, true);
      const valid = edge('valid', 'geraet', other.id, true);
      const patch = app.build(snapshot(device, component, other, invalid, valid));
      assert.deepEqual(patch.u.page.cells.r, ['rerouted']);
      assert.equal(patch.u.page.cells.i.length, 1);
      const replacement = patch.u.page.cells.i[0];
      assert.equal(replacement.source, 'geraet');
      assert.equal(replacement.target, component.id);
      const repaired = snapshot(device, component, other, valid,
        edge(replacement.id, replacement.source, replacement.target, true));
      assert.equal(app.build(repaired), null);
    });
  }
}

test('Entfernt auch manuelle Verbindungen zwischen Komponenten', () => {
  const manual = edge('manual', 'flap', 'rotating');
  const invalid = edge('rerouted', 'flap', 'rotating', true);
  const patch = loadApp().build(snapshot(device, flap, rotating, manual, invalid));
  assert.deepEqual(patch.u.page.cells.r, ['manual', 'rerouted']);
  assert.equal(patch.u.page.cells.i.length, 2);
});

test('Automatische Kanten müssen Gerät und unterstützte Komponente verbinden', () => {
  const invalidEdges = [
    edge('device-loop', 'geraet', 'geraet', true),
    edge('unknown-component', 'geraet', 'other', true)
  ];
  const patch = loadApp().build(snapshot(device, vertex('other'), ...invalidEdges));
  assert.deepEqual(patch.u.page.cells.r, ['device-loop', 'unknown-component']);
  assert.equal(patch.u.page.cells.i.length, 0);
});

const parseStyle = value => Object.fromEntries(value.split(';').filter(Boolean).map(part => {
  const at = part.indexOf('=');
  return at < 0 ? [part, true] : [part.slice(0, at), part.slice(at + 1)];
}));
const positionedDevice = { ...device, position: { x: 160, y: 160 }, size: { width: 160, height: 80 } };
function interfaceElement(id, x, y, label = 'TCP') {
  const result = vertex(id, 'schnittstelle');
  result.position = { x, y };
  result.size = { width: 40, height: 40 };
  result.label = label;
  result.rawStyle = 'ellipse;html=1;whiteSpace=nowrap;overflow=visible;aspect=fixed;rotatable=0;editable=1;labelPosition=left;verticalLabelPosition=middle;align=right;verticalAlign=middle;spacing=6;labelPerimeter=0;';
  result.style = parseStyle(result.rawStyle);
  return result;
}
function interfaceEdge(id, target) {
  const result = edge(id, 'geraet', target, true);
  result.rawStyle = 'edgeStyle=orthogonalEdgeStyle;startArrow=none;endArrow=none;dashed=1;';
  result.style = parseStyle(result.rawStyle);
  return result;
}
function resultingStyle(patch, element) {
  return patch?.u.page.cells.u?.[element.id]?.style || element.rawStyle;
}

for (const [direction, x, y, labelPosition, verticalLabelPosition, align, verticalAlign] of [
  ['links', 60, 180, 'left', 'middle', 'right', 'middle'],
  ['oben', 220, 40, 'center', 'top', 'center', 'bottom'],
  ['rechts', 380, 180, 'right', 'middle', 'left', 'middle'],
  ['unten', 220, 320, 'center', 'bottom', 'center', 'top'],
  ['diagonal mit Gleichstand rechts', 320, 280, 'right', 'middle', 'left', 'middle'],
  ['diagonal mit Gleichstand links', 120, 80, 'left', 'middle', 'right', 'middle'],
  ['knapp überwiegend vertikal', 320, 281, 'center', 'bottom', 'center', 'top'],
  ['identische Mittelpunkte', 220, 180, 'right', 'middle', 'left', 'middle']
]) {
  test(`Schnittstelle ${direction}: Außenbeschriftung und gestrichelte Geräteverbindung`, () => {
    const item = interfaceElement('interface', x, y);
    const patch = loadApp().build(snapshot(positionedDevice, item));
    const styleText = resultingStyle(patch, item);
    const style = parseStyle(styleText);
    assert.deepEqual([style.labelPosition, style.verticalLabelPosition, style.align, style.verticalAlign],
      [labelPosition, verticalLabelPosition, align, verticalAlign]);
    assert.equal(style.ellipse, true);
    assert.equal(style.aspect, 'fixed');
    assert.equal(style.editable, '1');
    assert.equal(style.whiteSpace, 'nowrap');
    assert.equal(style.labelPerimeter, '0');
    assert.equal(patch.u.page.cells.i.length, 1);
    const connection = patch.u.page.cells.i[0];
    assert.equal(connection.source, 'geraet');
    assert.equal(connection.target, item.id);
    const lineStyle = parseStyle(connection.style);
    assert.equal(lineStyle.dashed, '1');
    assert.equal(lineStyle.startArrow, 'none');
    assert.equal(lineStyle.endArrow, 'none');
    assert.equal(lineStyle.edgeStyle, 'orthogonalEdgeStyle');
    const normalized = { ...item, rawStyle: styleText, style };
    assert.equal(loadApp().build(snapshot(positionedDevice, normalized, interfaceEdge('line', item.id))), null);
  });
}

test('Umbenennen von Schnittstellen verändert Namen und bestehende Verbindungen nicht durch die Automatik', () => {
  for (const name of ['TCP', 'Service', 'Web Interface', 'Feldbus', 'EtherCAT', 'Whatever Bus']) {
    const item = interfaceElement('interface', 60, 180, name);
    assert.equal(loadApp().build(snapshot(positionedDevice, item, interfaceEdge('line', item.id))), null);
    assert.equal(item.label, name);
  }
});

test('Wechsel der Seite aktualisiert nur den Textstil und erhält Namen, Kante und eigenen Stil', () => {
  const item = interfaceElement('interface', 380, 180, 'Web Interface');
  item.rawStyle += 'fillColor=#ff0000;fontSize=18;';
  item.style = parseStyle(item.rawStyle);
  const patch = loadApp().build(snapshot(positionedDevice, item, interfaceEdge('line', item.id)));
  assert.equal(patch.u.page.cells.i.length, 0);
  assert.equal(patch.u.page.cells.r.length, 0);
  const update = patch.u.page.cells.u[item.id];
  assert.deepEqual(Object.keys(update), ['style']);
  const style = parseStyle(update.style);
  assert.equal(style.labelPosition, 'right');
  assert.equal(style.align, 'left');
  assert.equal(style.fillColor, '#ff0000');
  assert.equal(style.fontSize, '18');
  assert.equal(item.label, 'Web Interface');
});

test('Verschieben des Geräts wird bei der Schnittstellenbeschriftung berücksichtigt', () => {
  const movedDevice = { ...positionedDevice, position: { x: -80, y: 160 } };
  const item = interfaceElement('interface', 60, 180);
  const patch = loadApp().build(snapshot(movedDevice, item, interfaceEdge('line', item.id)));
  assert.equal(parseStyle(resultingStyle(patch, item)).labelPosition, 'right');
  assert.equal(patch.u.page.cells.i.length, 0);
});

test('Schnittstellen in Gruppen werden anhand ihrer absoluten Position eingeordnet', () => {
  const group = { ...vertex('group'), position: { x: 300, y: 0 }, size: { width: 200, height: 200 } };
  const item = interfaceElement('interface', 80, 80);
  item.attributes.cell.parent = group.id;
  const patch = loadApp().build(snapshot(positionedDevice, group, item, interfaceEdge('line', item.id)));
  assert.equal(parseStyle(resultingStyle(patch, item)).labelPosition, 'right');
});

for (const [source, target] of [[undefined, 'interface'], ['geraet', undefined], ['flap', 'interface'], ['interface', 'flap']]) {
  test(`Schnittstellenverbindung ${source} -> ${target} wird bereinigt und korrekt ersetzt`, () => {
    const item = interfaceElement('interface', 60, 180);
    const invalid = edge('broken', source, target, true);
    const validComponentEdge = edge('valid-flap', 'geraet', 'flap', true);
    const patch = loadApp().build(snapshot(positionedDevice, flap, item, invalid, validComponentEdge));
    assert.deepEqual(patch.u.page.cells.r, ['broken']);
    assert.equal(patch.u.page.cells.i.length, 1);
    assert.equal(patch.u.page.cells.i[0].target, item.id);
    assert.equal(parseStyle(patch.u.page.cells.i[0].style).dashed, '1');
  });
}

test('Linientyp wird beim Umstecken zwischen Schnittstelle und Komponente angepasst', () => {
  const item = interfaceElement('interface', 60, 180);
  const wrongSolid = edge('solid', 'geraet', item.id, true);
  let patch = loadApp().build(snapshot(positionedDevice, item, wrongSolid));
  assert.equal(patch.u.page.cells.i.length, 0);
  assert.equal(parseStyle(patch.u.page.cells.u.solid.style).dashed, '1');
  const wrongDashed = interfaceEdge('dashed', 'flap');
  patch = loadApp().build(snapshot(device, flap, wrongDashed));
  assert.equal(patch.u.page.cells.i.length, 0);
  assert.equal(parseStyle(patch.u.page.cells.u.dashed.style).dashed, '0');
});

test('Schnittstelle ohne Gerät erzeugt keine Kante', () => {
  assert.equal(loadApp().build(snapshot(interfaceElement('interface', 60, 180))), null);
});


for (const [source, target] of [
  ['interface', undefined], [undefined, 'interface'],
  ['interface', 'flap'], ['flap', 'interface'],
  ['interface', 'other-interface']
]) {
  test(`Manuelle Schnittstellenkante ${source} -> ${target} wird bei bestehender Geräteverbindung entfernt`, () => {
    const item = interfaceElement('interface', 60, 180);
    const other = interfaceElement('other-interface', 60, 280);
    const invalid = edge('manual', source, target);
    const patch = loadApp().build(snapshot(positionedDevice, item, other, flap, invalid,
      interfaceEdge('valid', item.id), interfaceEdge('valid-other', other.id),
      edge('valid-flap', 'geraet', 'flap', true)));
    assert.deepEqual(patch.u.page.cells.r, ['manual']);
    assert.deepEqual(patch.u.page.cells.i, []);
  });
}

for (const [source, target] of [['interface', undefined], [undefined, 'interface']]) {
  test(`Lose manuelle Schnittstellenkante ${source} -> ${target} wird durch Geräteverbindung ersetzt`, () => {
    const item = interfaceElement('interface', 60, 180);
    const patch = loadApp().build(snapshot(positionedDevice, item, edge('manual', source, target)));
    assert.deepEqual(patch.u.page.cells.r, ['manual']);
    assert.equal(patch.u.page.cells.i.length, 1);
    const connection = patch.u.page.cells.i[0];
    assert.equal(connection.source, 'geraet');
    assert.equal(connection.target, item.id);
    assert.equal(parseStyle(connection.style).dashed, '1');
  });
}

for (const [source, target] of [['interface', 'geraet'], ['geraet', 'interface']]) {
  test(`Manuelle Geräteverbindung ${source} -> ${target} bleibt gestrichelt ohne Pfeilspitzen erhalten`, () => {
    const item = interfaceElement('interface', 60, 180);
    const manual = edge('manual', source, target);
    manual.rawStyle = 'dashed=0;startArrow=classic;endArrow=classic;strokeColor=#ff0000;';
    manual.style = parseStyle(manual.rawStyle);
    const app = loadApp();
    const patch = app.build(snapshot(positionedDevice, item, manual));
    assert.deepEqual(patch.u.page.cells.r, []);
    assert.deepEqual(patch.u.page.cells.i, []);
    const styleText = patch.u.page.cells.u.manual.style;
    const style = parseStyle(styleText);
    assert.equal(style.dashed, '1');
    assert.equal(style.startArrow, 'none');
    assert.equal(style.endArrow, 'none');
    assert.equal(style.strokeColor, '#ff0000');
    assert.equal(app.build(snapshot(positionedDevice, item, { ...manual, rawStyle: styleText, style })), null);
  });
}


for (const component of [flap, rotating]) {
  for (const [source, target] of [[component.id, undefined], [undefined, component.id]]) {
    for (const hasConnection of [true, false]) {
      test(`${component.attributes.data.componentType}: Lose manuelle Kante ${source} -> ${target}, Geräteverbindung vorhanden: ${hasConnection}`, () => {
        const valid = edge('valid', 'geraet', component.id, true);
        const patch = loadApp().build(snapshot(device, component, edge('loose', source, target),
          ...(hasConnection ? [valid] : [])));
        assert.deepEqual(patch.u.page.cells.r, ['loose']);
        assert.equal(patch.u.page.cells.i.length, hasConnection ? 0 : 1);
        if (!hasConnection) {
          const replacement = patch.u.page.cells.i[0];
          assert.equal(replacement.source, 'geraet');
          assert.equal(replacement.target, component.id);
          const style = parseStyle(replacement.style);
          assert.equal(style.dashed, '0');
          assert.equal(style.startArrow, 'none');
          assert.equal(style.endArrow, 'none');
        }
      });
    }
  }
  for (const [source, target] of [[component.id, 'geraet'], ['geraet', component.id]]) {
    test(`${component.attributes.data.componentType}: Manuelle Geräteverbindung ${source} -> ${target} wird durchgezogen ohne Pfeilspitzen`, () => {
      const manual = edge('manual', source, target);
      manual.rawStyle = 'dashed=1;startArrow=classic;endArrow=classic;strokeColor=#ff0000;';
      manual.style = parseStyle(manual.rawStyle);
      const app = loadApp();
      const patch = app.build(snapshot(device, component, manual));
      assert.deepEqual(patch.u.page.cells.r, []);
      assert.deepEqual(patch.u.page.cells.i, []);
      const styleText = patch.u.page.cells.u.manual.style;
      const style = parseStyle(styleText);
      assert.equal(style.dashed, '0');
      assert.equal(style.startArrow, 'none');
      assert.equal(style.endArrow, 'none');
      assert.equal(style.strokeColor, '#ff0000');
      assert.equal(app.build(snapshot(device, component, { ...manual, rawStyle: styleText, style })), null);
    });
  }
}

test('Bereinigt lose Kanten auch bei älteren Komponenten mit DisplayText', () => {
  const legacy = vertex('legacy');
  legacy.attributes.data.DisplayText = 'Klappe';
  const patch = loadApp().build(snapshot(device, legacy, edge('loose', legacy.id, undefined)));
  assert.deepEqual(patch.u.page.cells.r, ['loose']);
  assert.equal(patch.u.page.cells.i[0].target, legacy.id);
});

test('Manuelle Linien ohne unterstützten Baustein bleiben erhalten', () => {
  const first = vertex('other-1');
  const second = vertex('other-2');
  assert.equal(loadApp().build(snapshot(device, first, second,
    edge('loose', first.id, undefined), edge('connected', first.id, second.id))), null);
});
