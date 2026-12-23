import { useMemo } from 'react';
import ReactFlow, { Background, BackgroundVariant, Controls, Edge, Handle, MarkerType, Node, NodeProps, Position } from 'reactflow';
import 'reactflow/dist/style.css';
import { Bot, ClipboardList, Smartphone, User } from 'lucide-react';
import type { AIAgent } from '@/hooks/use-ai-agents';

interface Props {
  agents: AIAgent[];
  onSelect: (agent: AIAgent) => void;
}

const NODE_WIDTH = 220;
const GAP_X = 40;
const GAP_Y = 190;

interface Link { from: string; to: string; mode: 'consult' | 'transfer' | 'both'; when?: string }

/** Ligações escolhidas em cada agente. "Permitir todos" aparece como aviso no cartão, sem linhas. */
function getLinks(agents: AIAgent[]): Link[] {
  const ids = new Set(agents.map((a) => a.id));
  return agents.flatMap((agent) => {
    const config = agent.call_agent_config || {};
    if (!agent.capabilities.includes('call_agent') || config.allow_all !== false) return [];
    return (config.allowed_agent_ids || []).filter((id) => ids.has(id) && id !== agent.id).map((to) => {
      const rule = (config.rules || []).find((r) => r.agent_id === to);
      return { from: agent.id, to, mode: rule?.mode || 'consult', when: rule?.topic_description };
    });
  });
}

/** Andar de cada agente: 0 é quem recebe o cliente; os demais ficam abaixo de quem passa para eles. */
function getLevels(agents: AIAgent[], links: Link[]): Map<string, number> {
  const levels = new Map<string, number>();
  const walk = (starts: AIAgent[]) => {
    let row = starts.filter((a) => !levels.has(a.id)).map((a) => a.id);
    row.forEach((id) => levels.set(id, 0));
    for (let level = 1; row.length > 0; level++) {
      row = [...new Set(row.flatMap((id) => links.filter((l) => l.from === id).map((l) => l.to)))].filter((id) => !levels.has(id));
      row.forEach((id) => levels.set(id, level));
    }
  };
  walk(agents.filter((a) => (a.connections || []).length > 0));
  walk(agents.filter((a) => !links.some((l) => l.to === a.id)));
  // Sobrou só quem está em círculo, sem ninguém de fora apontando
  agents.forEach((a) => walk([a]));
  return levels;
}

/** Pontos laterais: ida em cima e volta embaixo, para as duas linhas não se cobrirem. */
const SIDE_HANDLES = [
  { id: 'right-out', type: 'source', position: Position.Right, top: '35%' },
  { id: 'left-in', type: 'target', position: Position.Left, top: '35%' },
  { id: 'left-out', type: 'source', position: Position.Left, top: '65%' },
  { id: 'right-in', type: 'target', position: Position.Right, top: '65%' },
] as const;

/** Desce por baixo do cartão; para o lado ou para cima, sai pela lateral. */
function getHandles(from: { x: number; y: number }, to: { x: number; y: number }) {
  if (to.y > from.y) return { sourceHandle: 'bottom', targetHandle: 'top' };
  if (to.y < from.y) return { sourceHandle: 'right-out', targetHandle: 'right-in' };
  return to.x > from.x
    ? { sourceHandle: 'right-out', targetHandle: 'left-in' }
    : { sourceHandle: 'left-out', targetHandle: 'right-in' };
}

function AgentNode({ data }: NodeProps<{ agent: AIAgent }>) {
  const { agent } = data;
  const fields = (agent.required_variables || []).length;
  const human = agent.default_user_name || agent.default_department_name;
  const callsAll = agent.capabilities.includes('call_agent') && (agent.call_agent_config || {}).allow_all !== false;
  return (
    <div
      className={`rounded-lg border bg-card text-card-foreground p-3 shadow-sm cursor-pointer hover:border-primary ${agent.is_active ? '' : 'border-dashed opacity-70'}`}
      style={{ width: NODE_WIDTH }}
    >
      <Handle id="top" type="target" position={Position.Top} className="!bg-muted-foreground" />
      {SIDE_HANDLES.map(({ top, ...handle }) => <Handle key={handle.id} {...handle} style={{ top }} className="!opacity-0" />)}
      <div className="flex items-center gap-2">
        <Bot className="h-4 w-4 text-primary shrink-0" />
        <span className="text-sm font-medium truncate">{agent.name}</span>
        <span className={`ml-auto h-2 w-2 rounded-full shrink-0 ${agent.is_active ? 'bg-green-500' : 'bg-gray-400'}`} />
      </div>
      <p className="mt-1 text-xs text-muted-foreground line-clamp-2">{agent.description || 'Sem descrição'}</p>
      <div className="mt-2 space-y-1 text-xs text-muted-foreground">
        {!agent.is_active && <p className="text-destructive">Desativado</p>}
        {callsAll && <p className="text-primary">Consulta todos os agentes</p>}
        {fields > 0 && (
          <p className="flex items-center gap-1"><ClipboardList className="h-3 w-3" />{fields === 1 ? '1 campo obrigatório' : `${fields} campos obrigatórios`}</p>
        )}
        <p className="flex items-center gap-1"><User className="h-3 w-3 shrink-0" /><span className="truncate">Humano: {human || 'não definido'}</span></p>
      </div>
      <Handle id="bottom" type="source" position={Position.Bottom} className="!bg-muted-foreground" />
    </div>
  );
}

function ConnectionNode({ data }: NodeProps<{ name: string }>) {
  return (
    <div className="rounded-full border bg-secondary text-secondary-foreground px-4 py-2 text-sm flex items-center justify-center gap-2" style={{ width: NODE_WIDTH }}>
      <Smartphone className="h-4 w-4 shrink-0" />
      <span className="truncate">{data.name}</span>
      <Handle type="source" position={Position.Bottom} className="!bg-muted-foreground" />
    </div>
  );
}

const nodeTypes = { agent: AgentNode, connection: ConnectionNode };

export function AgentNetwork({ agents, onSelect }: Props) {
  const { nodes, edges } = useMemo(() => {
    const links = getLinks(agents);
    const levels = getLevels(agents, links);
    const connections = new Map<string, string>();
    agents.forEach((a) => (a.connections || []).forEach((c) => connections.set(c.id, c.name)));

    const rows: string[][] = [[...connections.keys()].map((id) => `c-${id}`)];
    agents.forEach((a) => {
      const level = (levels.get(a.id) || 0) + 1;
      (rows[level] = rows[level] || []).push(a.id);
    });

    const position = new Map<string, { x: number; y: number }>();
    rows.forEach((row, level) => row.forEach((id, i) => {
      const width = row.length * NODE_WIDTH + (row.length - 1) * GAP_X;
      position.set(id, { x: i * (NODE_WIDTH + GAP_X) - width / 2, y: level === 0 ? 0 : 100 + (level - 1) * GAP_Y });
    }));

    const nodes: Node[] = [
      ...[...connections].map(([id, name]) => ({ id: `c-${id}`, type: 'connection', position: position.get(`c-${id}`)!, data: { name } })),
      ...agents.map((agent) => ({ id: agent.id, type: 'agent', position: position.get(agent.id)!, data: { agent } })),
    ];
    const line = (color: string) => ({ stroke: `hsl(var(--${color}))`, strokeWidth: 2 });
    const edges: Edge[] = [
      ...agents.flatMap((a) => (a.connections || []).map((c) => ({
        id: `c-${c.id}-${a.id}`, source: `c-${c.id}`, target: a.id, targetHandle: 'top', style: line('muted-foreground'),
      }))),
      ...links.map((l) => {
        const consult = l.mode === 'consult';
        return {
          id: `${l.from}-${l.to}`,
          source: l.from,
          target: l.to,
          ...getHandles(position.get(l.from)!, position.get(l.to)!),
          style: { ...line(consult ? 'muted-foreground' : 'primary'), ...(consult ? { strokeDasharray: '6 4' } : {}) },
          markerEnd: { type: MarkerType.ArrowClosed, color: `hsl(var(--${consult ? 'muted-foreground' : 'primary'}))` },
        };
      }),
    ];
    return { nodes, edges };
  }, [agents]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-muted-foreground">
        <span className="flex items-center gap-2"><span className="w-6 border-t-2 border-primary" />passa o cliente</span>
        <span className="flex items-center gap-2"><span className="w-6 border-t-2 border-dashed border-muted-foreground" />só consulta</span>
        <span>Toque em um agente para configurar.</span>
      </div>
      <div className="h-[65vh] min-h-[400px] rounded-lg border">
        <ReactFlow
          key={nodes.map((n) => n.id).join()}
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodeClick={(_, node) => node.type === 'agent' && onSelect(node.data.agent)}
          nodesDraggable={false}
          nodesConnectable={false}
          edgesFocusable={false}
          minZoom={0.2}
          fitView
          fitViewOptions={{ padding: 0.1, maxZoom: 1 }}
        >
          <Controls showInteractive={false} />
          <Background variant={BackgroundVariant.Dots} gap={20} size={1} />
        </ReactFlow>
      </div>
    </div>
  );
}
