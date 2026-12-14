import { Schema, Type } from '@google/genai';
import { AgentId } from '../types/domain';
import {
  AgentJsonSchemaNode,
  getAgentOutputSchemaDescriptor,
  JsonSchemaNodeType
} from '../config/agentOutputSchemas';

const GEMINI_TYPE_MAP: Record<JsonSchemaNodeType, Type> = {
  OBJECT: Type.OBJECT,
  ARRAY: Type.ARRAY,
  STRING: Type.STRING,
  NUMBER: Type.NUMBER,
  BOOLEAN: Type.BOOLEAN
};

/**
 * Ánh xạ descriptor lược đồ thuần JSON sang `Schema` của `@google/genai`,
 * chỉ giữ lại các khóa hợp lệ của Gemini API (tự động lược bỏ `sampleValue` chỉ dùng ở client).
 */
export function toGeminiSchema(node: AgentJsonSchemaNode): Schema {
  const schema: Schema = {
    type: GEMINI_TYPE_MAP[node.type]
  };

  if (node.description) {
    schema.description = node.description;
  }

  if (node.enum && node.enum.length > 0) {
    schema.enum = [...node.enum];
  }

  if (node.properties) {
    const mappedProps: Record<string, Schema> = {};
    for (const [key, propNode] of Object.entries(node.properties)) {
      mappedProps[key] = toGeminiSchema(propNode);
    }
    schema.properties = mappedProps;
  }

  if (node.items) {
    schema.items = toGeminiSchema(node.items);
  }

  if (node.required && node.required.length > 0) {
    schema.required = [...node.required];
  }

  return schema;
}

export function getAgentResponseSchema(agentId: AgentId, mode: string = 'standard'): Schema | undefined {
  const descriptor = getAgentOutputSchemaDescriptor(agentId, mode);
  if (!descriptor) {
    return undefined;
  }
  return toGeminiSchema(descriptor);
}
