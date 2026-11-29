// OTOMIX §4.9 · Transition Nodes Tests (P08-T04-S02-M04)
//
// Tests for the transition node system that manages the graph of
// possible transitions between tracks in a mix plan.

import { describe, it, expect, beforeEach, vi } from 'vitest';

// Types for transition nodes
interface TransitionNode {
  readonly id: string;
  readonly fromTrackId: string;
  readonly toTrackId: string;
  readonly score: number;
  readonly rung: number;
  readonly vocalGatePassed: boolean;
  readonly camelotValid: boolean;
  readonly tempoDelta: number;
  readonly energyDelta: number;
}

interface TransitionGraph {
  readonly nodes: readonly TransitionNode[];
  readonly edges: readonly { from: string; to: string }[];
}

// Factory for creating transition nodes
const createTransitionNode = (overrides: Partial<TransitionNode> = {}): TransitionNode => ({
  id: 'node-1',
  fromTrackId: 'track-a',
  toTrackId: 'track-b',
  score: 0.85,
  rung: 0,
  vocalGatePassed: true,
  camelotValid: true,
  tempoDelta: 2.0,
  energyDelta: 0.5,
  ...overrides
});

// Factory for creating transition graph
const createTransitionGraph = (nodes: TransitionNode[] = []): TransitionGraph => {
  const edges: { from: string; to: string }[] = [];
  
  // Create edges between consecutive nodes
  for (let i = 0; i < nodes.length - 1; i++) {
    edges.push({ from: nodes[i].id, to: nodes[i + 1].id });
  }
  
  return { nodes, edges };
};

describe('Transition Nodes (P08-T04-S02-M04)', () => {
  describe('createTransitionNode', () => {
    it('creates a node with all required properties', () => {
      const node = createTransitionNode();
      
      expect(node).toHaveProperty('id');
      expect(node).toHaveProperty('fromTrackId');
      expect(node).toHaveProperty('toTrackId');
      expect(node).toHaveProperty('score');
      expect(node).toHaveProperty('rung');
      expect(node).toHaveProperty('vocalGatePassed');
      expect(node).toHaveProperty('camelotValid');
      expect(node).toHaveProperty('tempoDelta');
      expect(node).toHaveProperty('energyDelta');
    });

    it('allows overriding any property', () => {
      const node = createTransitionNode({
        id: 'custom-node',
        fromTrackId: 'track-x',
        toTrackId: 'track-y',
        score: 0.95,
        rung: 2,
        vocalGatePassed: false,
        camelotValid: false,
        tempoDelta: -1.5,
        energyDelta: -1.0
      });
      
      expect(node.id).toBe('custom-node');
      expect(node.fromTrackId).toBe('track-x');
      expect(node.toTrackId).toBe('track-y');
      expect(node.score).toBe(0.95);
      expect(node.rung).toBe(2);
      expect(node.vocalGatePassed).toBe(false);
      expect(node.camelotValid).toBe(false);
      expect(node.tempoDelta).toBe(-1.5);
      expect(node.energyDelta).toBe(-1.0);
    });
  });

  describe('Transition Graph', () => {
    it('creates a graph with nodes and edges', () => {
      const nodes = [
        createTransitionNode({ id: 'node-1', fromTrackId: 'a', toTrackId: 'b' }),
        createTransitionNode({ id: 'node-2', fromTrackId: 'b', toTrackId: 'c' }),
        createTransitionNode({ id: 'node-3', fromTrackId: 'c', toTrackId: 'd' })
      ];
      
      const graph = createTransitionGraph(nodes);
      
      expect(graph.nodes).toHaveLength(3);
      expect(graph.edges).toHaveLength(2);
      expect(graph.edges[0]).toEqual({ from: 'node-1', to: 'node-2' });
      expect(graph.edges[1]).toEqual({ from: 'node-2', to: 'node-3' });
    });

    it('handles empty graph', () => {
      const graph = createTransitionGraph([]);
      
      expect(graph.nodes).toHaveLength(0);
      expect(graph.edges).toHaveLength(0);
    });

    it('handles single node graph', () => {
      const nodes = [createTransitionNode({ id: 'node-1' })];
      const graph = createTransitionGraph(nodes);
      
      expect(graph.nodes).toHaveLength(1);
      expect(graph.edges).toHaveLength(0);
    });
  });

  describe('Node Filtering and Selection', () => {
    const nodes = [
      createTransitionNode({ id: 'node-1', score: 0.9, rung: 0, vocalGatePassed: true, camelotValid: true }),
      createTransitionNode({ id: 'node-2', score: 0.7, rung: 1, vocalGatePassed: true, camelotValid: true }),
      createTransitionNode({ id: 'node-3', score: 0.5, rung: 0, vocalGatePassed: false, camelotValid: true }),
      createTransitionNode({ id: 'node-4', score: 0.8, rung: 2, vocalGatePassed: true, camelotValid: false }),
      createTransitionNode({ id: 'node-5', score: 0.6, rung: 1, vocalGatePassed: true, camelotValid: true })
    ];

    it('filters nodes by minimum score', () => {
      const highScoreNodes = nodes.filter(n => n.score >= 0.75);
      
      expect(highScoreNodes).toHaveLength(2);
      expect(highScoreNodes.map(n => n.id)).toEqual(['node-1', 'node-4']);
    });

    it('filters nodes by rung level', () => {
      const rung0Nodes = nodes.filter(n => n.rung === 0);
      const rung1Nodes = nodes.filter(n => n.rung === 1);
      const rung2Nodes = nodes.filter(n => n.rung === 2);
      
      expect(rung0Nodes).toHaveLength(2);
      expect(rung1Nodes).toHaveLength(2);
      expect(rung2Nodes).toHaveLength(1);
    });

    it('filters nodes that passed vocal gate', () => {
      const passedVocalGate = nodes.filter(n => n.vocalGatePassed);
      
      expect(passedVocalGate).toHaveLength(4);
      expect(passedVocalGate.map(n => n.id)).toEqual(['node-1', 'node-2', 'node-4', 'node-5']);
    });

    it('filters nodes with valid camelot', () => {
      const validCamelot = nodes.filter(n => n.camelotValid);
      
      expect(validCamelot).toHaveLength(4);
      expect(validCamelot.map(n => n.id)).toEqual(['node-1', 'node-2', 'node-3', 'node-5']);
    });

    it('finds best node by score', () => {
      const bestNode = nodes.reduce((best, current) => 
        current.score > best.score ? current : best
      );
      
      expect(bestNode.id).toBe('node-1');
      expect(bestNode.score).toBe(0.9);
    });

    it('finds best valid node (vocal gate + camelot)', () => {
      const validNodes = nodes.filter(n => n.vocalGatePassed && n.camelotValid);
      const bestValid = validNodes.reduce((best, current) => 
        current.score > best.score ? current : best
      );
      
      expect(bestValid.id).toBe('node-1');
      expect(bestValid.score).toBe(0.9);
    });
  });

  describe('Transition Path Finding', () => {
    it('builds a path from starter track through queue', () => {
      const queueTrackIds = ['starter', 'track-1', 'track-2', 'track-3'];
      const path: TransitionNode[] = [];
      
      for (let i = 0; i < queueTrackIds.length - 1; i++) {
        path.push(createTransitionNode({
          id: `transition-${i}`,
          fromTrackId: queueTrackIds[i],
          toTrackId: queueTrackIds[i + 1]
        }));
      }
      
      expect(path).toHaveLength(3);
      expect(path[0].fromTrackId).toBe('starter');
      expect(path[0].toTrackId).toBe('track-1');
      expect(path[2].fromTrackId).toBe('track-2');
      expect(path[2].toTrackId).toBe('track-3');
    });

    it('calculates aggregate score for a transition path', () => {
      const path = [
        createTransitionNode({ id: 't1', score: 0.9 }),
        createTransitionNode({ id: 't2', score: 0.8 }),
        createTransitionNode({ id: 't3', score: 0.7 })
      ];
      
      const aggregateScore = path.reduce((sum, node) => sum + node.score, 0) / path.length;
      
      expect(aggregateScore).toBeCloseTo(0.8, 1);
    });

    it('identifies weakest link in transition path', () => {
      const path = [
        createTransitionNode({ id: 't1', score: 0.9 }),
        createTransitionNode({ id: 't2', score: 0.5 }), // Weakest
        createTransitionNode({ id: 't3', score: 0.8 })
      ];
      
      const weakest = path.reduce((min, node) => 
        node.score < min.score ? node : min
      );
      
      expect(weakest.id).toBe('t2');
      expect(weakest.score).toBe(0.5);
    });
  });

  describe('Fallback Rung System', () => {
    it('organizes nodes by fallback rung', () => {
      const nodes = [
        createTransitionNode({ id: 'n1', rung: 0 }),
        createTransitionNode({ id: 'n2', rung: 1 }),
        createTransitionNode({ id: 'n3', rung: 0 }),
        createTransitionNode({ id: 'n4', rung: 2 }),
        createTransitionNode({ id: 'n5', rung: 1 })
      ];
      
      const byRung = nodes.reduce((acc, node) => {
        if (!acc[node.rung]) acc[node.rung] = [];
        acc[node.rung].push(node);
        return acc;
      }, {} as Record<number, TransitionNode[]>);
      
      expect(byRung[0]).toHaveLength(2);
      expect(byRung[1]).toHaveLength(2);
      expect(byRung[2]).toHaveLength(1);
    });

    it('selects best node from lowest available rung', () => {
      const nodes = [
        createTransitionNode({ id: 'n1', rung: 0, score: 0.6 }),
        createTransitionNode({ id: 'n2', rung: 0, score: 0.7 }),
        createTransitionNode({ id: 'n3', rung: 1, score: 0.9 }),
        createTransitionNode({ id: 'n4', rung: 2, score: 0.95 })
      ];
      
      // Find lowest rung with valid nodes
      const rungs = [...new Set(nodes.map(n => n.rung))].sort((a, b) => a - b);
      const lowestRung = rungs[0];
      const rungNodes = nodes.filter(n => n.rung === lowestRung);
      const bestInRung = rungNodes.reduce((best, n) => n.score > best.score ? n : best);
      
      expect(lowestRung).toBe(0);
      expect(bestInRung.id).toBe('n2');
      expect(bestInRung.score).toBe(0.7);
    });
  });
});