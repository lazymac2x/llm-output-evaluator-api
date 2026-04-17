import { Hono } from 'hono';
import { cors } from 'hono/cors';

const app = new Hono().basePath('/llm-evaluator');

app.use('*', cors());

// ─── Utility Functions ──────────────────────────────────────

function calculateOutputQuality(output, criteria = []) {
  if (!output || typeof output !== 'string') {
    return { score: 0, issues: ['Invalid output format'] };
  }

  const outputLength = output.length;
  const wordCount = output.split(/\s+/).filter(w => w).length;
  const sentenceCount = (output.match(/[.!?]+/g) || []).length;

  const metrics = {
    length_score: Math.min(100, (outputLength / 500) * 100),
    coherence_score: sentenceCount > 0 ? Math.min(100, (wordCount / sentenceCount) * 15) : 50,
    completeness_score: wordCount > 20 ? 85 : Math.min(100, (wordCount / 20) * 100),
  };

  let criteriaScore = 100;
  const issues = [];

  if (criteria.length > 0) {
    const criteriaMatches = criteria.filter(c =>
      output.toLowerCase().includes(c.toLowerCase())
    ).length;
    criteriaScore = (criteriaMatches / criteria.length) * 100;

    criteria.forEach(c => {
      if (!output.toLowerCase().includes(c.toLowerCase())) {
        issues.push(`Missing criterion: "${c}"`);
      }
    });
  }

  const finalScore = Math.round(
    (metrics.length_score * 0.3 +
      metrics.coherence_score * 0.3 +
      metrics.completeness_score * 0.2 +
      criteriaScore * 0.2)
  );

  return {
    score: finalScore,
    metrics,
    criteria_score: Math.round(criteriaScore),
    issues,
    length_chars: outputLength,
    word_count: wordCount,
    sentence_count: sentenceCount,
  };
}

function detectHallucinations(output, context = '', knowledgeBase = []) {
  if (!output || typeof output !== 'string') {
    return { hallucination_risk: 'unknown', detected_issues: [] };
  }

  const issues = [];
  let riskScore = 0;

  // Check for unsupported claims
  const claimPatterns = [
    /\b(I )?will (definitely|certainly|guarantee|promise).{1,50}?\./gi,
    /\b(This will|This shall) (never|always|definitely).{1,50}?\./gi,
  ];

  claimPatterns.forEach(pattern => {
    const matches = output.match(pattern);
    if (matches) {
      issues.push(`Absolute claims detected: ${matches.slice(0, 2).join('; ')}`);
      riskScore += 20;
    }
  });

  // Check for contradictions within output
  const sentences = output.split(/[.!?]+/).filter(s => s.trim());
  if (sentences.length >= 2) {
    for (let i = 0; i < sentences.length - 1; i++) {
      const s1 = sentences[i].toLowerCase();
      const s2 = sentences[i + 1].toLowerCase();

      if ((s1.includes('yes') && s2.includes('no')) ||
          (s1.includes('true') && s2.includes('false')) ||
          (s1.includes('is') && s2.includes('is not'))) {
        issues.push('Potential self-contradiction detected');
        riskScore += 15;
        break;
      }
    }
  }

  // Check for knowledge base mismatches
  if (knowledgeBase.length > 0) {
    const outputLower = output.toLowerCase();
    const mismatches = knowledgeBase.filter(kb =>
      outputLower.includes(kb.toLowerCase())
    ).length;

    if (mismatches === 0 && knowledgeBase.length > 0) {
      riskScore += 10;
    }
  }

  // Check for vague language
  const vaguePatterns = /\b(maybe|perhaps|possibly|might|could|somewhat|fairly|rather|quite)\b/gi;
  const vagueMatches = output.match(vaguePatterns) || [];
  if (vagueMatches.length > (output.split(/\s+/).length / 10)) {
    issues.push(`High use of hedging language (${vagueMatches.length} instances)`);
    riskScore += 10;
  }

  const riskLevel =
    riskScore > 50 ? 'high' :
    riskScore > 20 ? 'medium' :
    'low';

  return {
    hallucination_risk: riskLevel,
    risk_score: Math.min(100, riskScore),
    detected_issues: issues.length > 0 ? issues : ['No obvious hallucinations detected'],
    vague_language_count: vagueMatches.length,
  };
}

function compareModelOutputs(output1, output2, evaluationCriteria = []) {
  if (!output1 || !output2) {
    throw new Error('Both outputs are required for comparison');
  }

  const eval1 = calculateOutputQuality(output1, evaluationCriteria);
  const eval2 = calculateOutputQuality(output2, evaluationCriteria);

  const halluc1 = detectHallucinations(output1);
  const halluc2 = detectHallucinations(output2);

  const len1 = output1.length;
  const len2 = output2.length;
  const word1 = output1.split(/\s+/).filter(w => w).length;
  const word2 = output2.split(/\s+/).filter(w => w).length;

  const winner = eval1.score > eval2.score ? 'output1' :
                 eval2.score > eval1.score ? 'output2' :
                 'tie';

  return {
    comparison: {
      quality_score_diff: eval1.score - eval2.score,
      hallucination_risk_1: halluc1.hallucination_risk,
      hallucination_risk_2: halluc2.hallucination_risk,
      length_ratio: len1 / len2,
      word_count_ratio: word1 / word2,
    },
    output1_metrics: {
      score: eval1.score,
      word_count: word1,
      length: len1,
      hallucination_risk: halluc1.hallucination_risk,
    },
    output2_metrics: {
      score: eval2.score,
      word_count: word2,
      length: len2,
      hallucination_risk: halluc2.hallucination_risk,
    },
    winner,
    recommendation: winner === 'output1' ? 'First output is superior' :
                    winner === 'output2' ? 'Second output is superior' :
                    'Both outputs are comparable',
  };
}

function generateScoreReport(outputs = [], evaluationType = 'quality', detailed = false) {
  if (!Array.isArray(outputs) || outputs.length === 0) {
    throw new Error('At least one output is required');
  }

  const evaluations = outputs.map((output, idx) => {
    const quality = calculateOutputQuality(output);
    const hallucinations = detectHallucinations(output);

    return {
      index: idx,
      output_preview: output.slice(0, 100) + (output.length > 100 ? '...' : ''),
      quality_score: quality.score,
      hallucination_risk: hallucinations.hallucination_risk,
      ...(detailed && {
        full_quality_metrics: quality.metrics,
        quality_issues: quality.issues,
        hallucination_issues: hallucinations.detected_issues,
      }),
    };
  });

  const scores = evaluations.map(e => e.quality_score);
  const avgScore = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
  const maxScore = Math.max(...scores);
  const minScore = Math.min(...scores);

  const riskCounts = {
    high: evaluations.filter(e => e.hallucination_risk === 'high').length,
    medium: evaluations.filter(e => e.hallucination_risk === 'medium').length,
    low: evaluations.filter(e => e.hallucination_risk === 'low').length,
  };

  return {
    summary: {
      total_outputs: outputs.length,
      evaluation_type: evaluationType,
      average_quality_score: avgScore,
      score_range: { min: minScore, max: maxScore },
      overall_hallucination_risk:
        riskCounts.high > 0 ? 'high' : riskCounts.medium > 0 ? 'medium' : 'low',
      hallucination_risk_breakdown: riskCounts,
    },
    evaluations: evaluations,
    recommendation:
      avgScore >= 80 ? 'Outputs are high quality' :
      avgScore >= 60 ? 'Outputs are acceptable but could be improved' :
      'Outputs require significant improvement',
  };
}

// ─── Info / Health ──────────────────────────────────────────

app.get('/', (c) => {
  return c.json({
    name: 'LLM Output Evaluator API',
    version: '1.0.0',
    description: 'Evaluate LLM output quality, accuracy, consistency, and detect hallucinations',
    tier: 'A',
    tools: [
      'evaluate_output_quality',
      'compare_model_performance',
      'detect_hallucination',
      'generate_score_report',
    ],
    endpoints: {
      health: 'GET /llm-evaluator/health',
      evaluate_quality: 'POST /llm-evaluator/api/v1/evaluate_output_quality',
      compare_models: 'POST /llm-evaluator/api/v1/compare_model_performance',
      detect_hallucination: 'POST /llm-evaluator/api/v1/detect_hallucination',
      generate_report: 'POST /llm-evaluator/api/v1/generate_score_report',
      mcp: 'POST /llm-evaluator/mcp (JSON-RPC 2.0)',
    },
  });
});

app.get('/health', (c) => {
  return c.json({
    status: 'ok',
    service: 'llm-output-evaluator-worker',
    version: '1.0.0',
    timestamp: new Date().toISOString(),
  });
});

// ─── API v1 Routes ──────────────────────────────────────────

app.post('/api/v1/evaluate_output_quality', async (c) => {
  try {
    const body = await c.req.json();
    const { output, criteria = [], max_length } = body;

    if (!output) {
      return c.json({ error: 'output is required' }, 400);
    }

    const result = calculateOutputQuality(output, criteria);
    return c.json({
      success: true,
      data: result,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return c.json({ error: err.message }, 400);
  }
});

app.post('/api/v1/compare_model_performance', async (c) => {
  try {
    const body = await c.req.json();
    const { model1_output, model2_output, evaluation_criteria = [] } = body;

    if (!model1_output || !model2_output) {
      return c.json({ error: 'model1_output and model2_output are required' }, 400);
    }

    const result = compareModelOutputs(model1_output, model2_output, evaluation_criteria);
    return c.json({
      success: true,
      data: result,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return c.json({ error: err.message }, 400);
  }
});

app.post('/api/v1/detect_hallucination', async (c) => {
  try {
    const body = await c.req.json();
    const { output, context = '', knowledge_base = [] } = body;

    if (!output) {
      return c.json({ error: 'output is required' }, 400);
    }

    const result = detectHallucinations(output, context, knowledge_base);
    return c.json({
      success: true,
      data: result,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return c.json({ error: err.message }, 400);
  }
});

app.post('/api/v1/generate_score_report', async (c) => {
  try {
    const body = await c.req.json();
    const { outputs, evaluation_type = 'quality', detailed = false } = body;

    if (!outputs || !Array.isArray(outputs) || outputs.length === 0) {
      return c.json({ error: 'outputs array is required and must not be empty' }, 400);
    }

    const result = generateScoreReport(outputs, evaluation_type, detailed);
    return c.json({
      success: true,
      data: result,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return c.json({ error: err.message }, 400);
  }
});

// ─── MCP Endpoint (JSON-RPC 2.0) ───────────────────────────

const MCP_SERVER_INFO = {
  name: 'llm-output-evaluator-api',
  version: '1.0.0',
};

const MCP_TOOLS = [
  {
    name: 'evaluate_output_quality',
    description: 'Evaluate the quality of an LLM output based on criteria such as length, coherence, and completeness',
    inputSchema: {
      type: 'object',
      properties: {
        output: { type: 'string', description: 'The LLM output to evaluate' },
        criteria: { type: 'array', items: { type: 'string' }, description: 'Optional evaluation criteria' },
      },
      required: ['output'],
    },
  },
  {
    name: 'compare_model_performance',
    description: 'Compare the performance of two LLM model outputs',
    inputSchema: {
      type: 'object',
      properties: {
        model1_output: { type: 'string', description: 'First model output' },
        model2_output: { type: 'string', description: 'Second model output' },
        evaluation_criteria: { type: 'array', items: { type: 'string' }, description: 'Optional criteria for comparison' },
      },
      required: ['model1_output', 'model2_output'],
    },
  },
  {
    name: 'detect_hallucination',
    description: 'Detect potential hallucinations in LLM output',
    inputSchema: {
      type: 'object',
      properties: {
        output: { type: 'string', description: 'The output to analyze' },
        context: { type: 'string', description: 'Optional context for the output' },
        knowledge_base: { type: 'array', items: { type: 'string' }, description: 'Optional knowledge base for verification' },
      },
      required: ['output'],
    },
  },
  {
    name: 'generate_score_report',
    description: 'Generate a comprehensive score report for multiple outputs',
    inputSchema: {
      type: 'object',
      properties: {
        outputs: { type: 'array', items: { type: 'string' }, description: 'Array of outputs to evaluate' },
        evaluation_type: { type: 'string', description: 'Type of evaluation (quality, consistency, etc)' },
        detailed: { type: 'boolean', description: 'Include detailed metrics' },
      },
      required: ['outputs'],
    },
  },
];

async function handleMcpToolCall(toolName, args) {
  switch (toolName) {
    case 'evaluate_output_quality':
      return {
        content: [
          { type: 'text', text: JSON.stringify(calculateOutputQuality(args.output, args.criteria)) },
        ],
      };

    case 'compare_model_performance':
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              compareModelOutputs(args.model1_output, args.model2_output, args.evaluation_criteria)
            ),
          },
        ],
      };

    case 'detect_hallucination':
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              detectHallucinations(args.output, args.context, args.knowledge_base)
            ),
          },
        ],
      };

    case 'generate_score_report':
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              generateScoreReport(args.outputs, args.evaluation_type, args.detailed)
            ),
          },
        ],
      };

    default:
      throw new Error(`Unknown tool: ${toolName}`);
  }
}

app.post('/mcp', async (c) => {
  try {
    const body = await c.req.json();
    const { method, id, params } = body;

    switch (method) {
      case 'initialize':
        return c.json({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: '2024-11-05',
            capabilities: { tools: { listChanged: false } },
            serverInfo: MCP_SERVER_INFO,
          },
        });

      case 'tools/list':
        return c.json({
          jsonrpc: '2.0',
          id,
          result: { tools: MCP_TOOLS },
        });

      case 'tools/call': {
        try {
          const result = await handleMcpToolCall(params.name, params.arguments || {});
          return c.json({ jsonrpc: '2.0', id, result });
        } catch (err) {
          return c.json({
            jsonrpc: '2.0',
            id,
            error: { code: -32603, message: err.message },
          });
        }
      }

      default:
        return c.json({
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Method not found: ${method}` },
        });
    }
  } catch (err) {
    return c.json({
      jsonrpc: '2.0',
      error: { code: -32700, message: 'Parse error' },
    }, 400);
  }
});

export default app;
