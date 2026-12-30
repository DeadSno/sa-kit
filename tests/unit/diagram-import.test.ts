import {
  buildRequirementGraph,
  mergeDiagramIntoGraph,
  parseBpmnDiagram,
  parseDiagram,
  parseDocument,
  parseDrawIoDiagram,
  parseStructurizrDsl,
} from '../../src/core/index.js';

describe('F-55.2: импорт диаграмм в граф', () => {
  it('BPMN: узлы и sequenceFlow', () => {
    const result = parseBpmnDiagram(`<definitions><process id="p1">
      <startEvent id="s1" name="Start"/><userTask id="t1" name="Оплата"/>
      <endEvent id="e1" name="End"/>
      <sequenceFlow id="f1" sourceRef="s1" targetRef="t1"/>
      <sequenceFlow id="f2" sourceRef="t1" targetRef="e1"/>
    </process></definitions>`);
    expect(result.nodes.map((n) => n.id)).toEqual(['s1', 't1', 'e1']);
    expect(result.edges).toHaveLength(2);
    expect(result.edges[0]).toMatchObject({ from: 's1', to: 't1', relation: 'depends-on' });
  });

  it('draw.io: клетки и рёбра source/target', () => {
    const result = parseDrawIoDiagram(
      `<mxfile><diagram><mxGraphModel><root>
        <mxCell id="a" value="Оплата"/>
        <mxCell id="b" value="Возврат"/>
        <mxCell id="e1" edge="1" source="a" target="b"/>
      </root></mxGraphModel></diagram></mxfile>`,
    );
    expect(result.nodes.map((n) => n.id)).toEqual(['a', 'b']);
    expect(result.edges).toEqual([expect.objectContaining({ from: 'a', to: 'b' })]);
  });

  it('Structurizr DSL: person/container и стрелки', () => {
    const result = parseStructurizrDsl(`workspace {
      user = person "Клиент"
      shop = softwareSystem "Магазин"
      api = container "API"
      user -> api "Заказывает"
      api -> shop "Использует"
    }`);
    expect(result.nodes.map((n) => n.id)).toEqual(['user', 'shop', 'api']);
    expect(result.edges).toHaveLength(2);
    expect(result.nodes.find((n) => n.id === 'user')?.kind).toBe('actor');
  });

  it('mergeDiagramIntoGraph идемпотентен и сохраняет граф требований', () => {
    const docs = [
      parseDocument(
        'fr.md',
        '---\nid: FR-001\ntype: prd\ntitle: T\nstatus: draft\n---\n\n# T\n\nТекст.\n',
      ),
    ];
    const graph = buildRequirementGraph(docs);
    const diagram = parseBpmnDiagram('<process id="p"><task id="FR-001" name="Оплата"/></process>');
    const merged = mergeDiagramIntoGraph(graph, diagram);
    const twice = mergeDiagramIntoGraph(merged, diagram);
    expect(twice.nodes.filter((n) => n.id === 'FR-001')).toHaveLength(1);
    expect(parseDiagram('<mxfile><mxCell id="x" value="A"/></mxfile>').format).toBe('drawio');
  });

  it('P1-65: mergeDiagramIntoGraph отбрасывает висячие рёбра и петли', () => {
    const graph = buildRequirementGraph([]);
    const diagram = parseBpmnDiagram(
      '<process id="p"><task id="a" name="A"/><task id="b" name="B"/>' +
        '<sequenceFlow id="f1" sourceRef="a" targetRef="MISSING"/>' +
        '<sequenceFlow id="f2" sourceRef="a" targetRef="a"/>' +
        '<sequenceFlow id="f3" sourceRef="a" targetRef="b"/></process>',
    );
    const merged = mergeDiagramIntoGraph(graph, diagram);
    expect(merged.edges).toEqual([expect.objectContaining({ from: 'a', to: 'b' })]);
  });
});
