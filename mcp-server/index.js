#!/usr/bin/env node
// Compass MCP Server — stdio transport
// Connects AI agents to Two Travel's Compass platform
//
// Config (env vars):
//   COMPASS_API_URL   = https://www.twotravelvip.com   (or localhost for dev)
//   COMPASS_AGENT_KEY = agent key from agent_keys table

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

const BASE_URL = (process.env.COMPASS_API_URL || 'https://www.twotravelvip.com').replace(/\/$/, '');
const AGENT_KEY = process.env.COMPASS_AGENT_KEY || '';

if (!AGENT_KEY) {
  process.stderr.write('ERROR: COMPASS_AGENT_KEY env var is required\n');
  process.exit(1);
}

// --- HTTP helper ---
async function compass(method, resource, { id, limit, filter, body } = {}) {
  const url = new URL(`${BASE_URL}/api/compass`);
  url.searchParams.set('resource', resource);
  if (id) url.searchParams.set('id', id);
  if (limit) url.searchParams.set('limit', String(limit));
  if (filter) url.searchParams.set('filter', JSON.stringify(filter));

  const res = await fetch(url.toString(), {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Agent-Key': AGENT_KEY,
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const json = await res.json();
  if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}

// --- Tool definitions ---
const TOOLS = [
  // CLIENTS (kickoffs)
  {
    name: 'list_clients',
    description: 'List Two Travel client trips (kickoffs). Each kickoff is a client travel booking.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Max results (default 100)' },
        filter: { type: 'object', description: 'Field=value filters e.g. {"status":"active"}' },
      },
    },
  },
  {
    name: 'get_client',
    description: 'Get a single client kickoff by ID.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Kickoff ID' } },
      required: ['id'],
    },
  },
  {
    name: 'update_client',
    description: 'Update fields on a client kickoff.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        fields: { type: 'object', description: 'Fields to update' },
      },
      required: ['id', 'fields'],
    },
  },

  // TASKS
  {
    name: 'list_tasks',
    description: 'List all tasks in Compass.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number' },
        filter: { type: 'object', description: 'e.g. {"status":"pending"} or {"assigned_to":"user_id"}' },
      },
    },
  },
  {
    name: 'get_task',
    description: 'Get a single task by ID.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
    },
  },
  {
    name: 'create_task',
    description: 'Create a new task in Compass.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        description: { type: 'string' },
        assigned_to: { type: 'string', description: 'User ID' },
        kickoff_id: { type: 'string', description: 'Related client kickoff ID' },
        due_date: { type: 'string', description: 'ISO date' },
        priority: { type: 'string', enum: ['low', 'medium', 'high', 'urgent'] },
      },
      required: ['title'],
    },
  },
  {
    name: 'update_task',
    description: 'Update a task (status, assignment, etc).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        fields: { type: 'object' },
      },
      required: ['id', 'fields'],
    },
  },

  // WEDDINGS (bodas)
  {
    name: 'list_weddings',
    description: 'List wedding events managed in Compass.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number' },
        filter: { type: 'object' },
      },
    },
  },
  {
    name: 'get_wedding',
    description: 'Get a single wedding by ID.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
    },
  },
  {
    name: 'update_wedding',
    description: 'Update a wedding record.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        fields: { type: 'object' },
      },
      required: ['id', 'fields'],
    },
  },

  // TICKETS
  {
    name: 'list_tickets',
    description: 'List support/operation tickets in Compass.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number' },
        filter: { type: 'object', description: 'e.g. {"status":"open"}' },
      },
    },
  },
  {
    name: 'get_ticket',
    description: 'Get a single ticket by ID.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
    },
  },
  {
    name: 'create_ticket',
    description: 'Create a new support/operation ticket.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        description: { type: 'string' },
        type: { type: 'string' },
        kickoff_id: { type: 'string' },
        priority: { type: 'string', enum: ['low', 'medium', 'high', 'urgent'] },
      },
      required: ['title'],
    },
  },
  {
    name: 'update_ticket',
    description: 'Update a ticket (status, notes, etc).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        fields: { type: 'object' },
      },
      required: ['id', 'fields'],
    },
  },

  // EXPENSES
  {
    name: 'list_expenses',
    description: 'List fixed expenses (gastos fijos) in Compass.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number' },
        filter: { type: 'object' },
      },
    },
  },

  // PROJECTS
  {
    name: 'list_projects',
    description: 'List internal projects in Compass.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number' },
        filter: { type: 'object' },
      },
    },
  },
  {
    name: 'create_project',
    description: 'Create a new project.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        description: { type: 'string' },
        status: { type: 'string' },
      },
      required: ['name'],
    },
  },
  {
    name: 'update_project',
    description: 'Update a project.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        fields: { type: 'object' },
      },
      required: ['id', 'fields'],
    },
  },

  // USERS (read-only)
  {
    name: 'list_users',
    description: 'List Two Travel panel users (read-only).',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'number' } },
    },
  },
];

// --- Tool execution ---
async function executeTool(name, args) {
  switch (name) {
    // Clients
    case 'list_clients': return compass('GET', 'kickoffs', { limit: args.limit, filter: args.filter });
    case 'get_client':   return compass('GET', 'kickoffs', { id: args.id });
    case 'update_client': return compass('PATCH', 'kickoffs', { id: args.id, body: args.fields });

    // Tasks
    case 'list_tasks':   return compass('GET', 'tasks', { limit: args.limit, filter: args.filter });
    case 'get_task':     return compass('GET', 'tasks', { id: args.id });
    case 'create_task':  return compass('POST', 'tasks', { body: args });
    case 'update_task':  return compass('PATCH', 'tasks', { id: args.id, body: args.fields });

    // Weddings
    case 'list_weddings':  return compass('GET', 'bodas', { limit: args.limit, filter: args.filter });
    case 'get_wedding':    return compass('GET', 'bodas', { id: args.id });
    case 'update_wedding': return compass('PATCH', 'bodas', { id: args.id, body: args.fields });

    // Tickets
    case 'list_tickets':   return compass('GET', 'compass_tickets', { limit: args.limit, filter: args.filter });
    case 'get_ticket':     return compass('GET', 'compass_tickets', { id: args.id });
    case 'create_ticket':  return compass('POST', 'compass_tickets', { body: args });
    case 'update_ticket':  return compass('PATCH', 'compass_tickets', { id: args.id, body: args.fields });

    // Expenses
    case 'list_expenses': return compass('GET', 'gastos_fijos', { limit: args.limit, filter: args.filter });

    // Projects
    case 'list_projects':   return compass('GET', 'projects', { limit: args.limit, filter: args.filter });
    case 'create_project':  return compass('POST', 'projects', { body: args });
    case 'update_project':  return compass('PATCH', 'projects', { id: args.id, body: args.fields });

    // Users
    case 'list_users': return compass('GET', 'panel_users', { limit: args.limit });

    default: throw new Error(`Unknown tool: ${name}`);
  }
}

// --- MCP Server ---
const server = new Server(
  { name: 'compass', version: '1.0.0' },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  try {
    const result = await executeTool(name, args || {});
    return {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
    };
  } catch (err) {
    return {
      content: [{ type: 'text', text: `Error: ${err.message}` }],
      isError: true,
    };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
process.stderr.write('Compass MCP server running\n');
