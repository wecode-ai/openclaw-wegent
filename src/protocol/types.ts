import type { ResponseTerminalReason, StructuredResponseLike, TaskMeta } from "../types.js";
import type { OpenclawBindShell, OpenclawDeviceType } from "../device-type.js";

export type DeviceRegisterPayload = {
  device_id: string;
  name: string;
  bind_shell: OpenclawBindShell;
  device_type: OpenclawDeviceType;
  capabilities: string[];
  executor_version: string;
  client_ip?: string;
};

export type DeviceHeartbeatPayload = {
  device_id: string;
  bind_shell: OpenclawBindShell;
  device_type: OpenclawDeviceType;
  running_task_ids: number[];
  executor_version: string;
};

export type TaskCancelPayload = {
  task_id: number;
  subtask_id: number;
};

export type TaskCloseSessionPayload = {
  task_id: number;
};

export type ResponseEnvelope<TData extends Record<string, unknown>> = TaskMeta & {
  data: TData;
};

export type ResponseOutputDeltaData = {
  delta: string;
  offset: number;
  block_id?: string;
  block_offset?: number;
};

export type ResponseOutputItemAddedData = {
  output_index: number;
  item: {
    type: "function_call";
    id: string;
    call_id: string;
    name: string;
    arguments: string;
  };
};

export type ResponseFunctionCallArgumentsDoneData = {
  call_id: string;
  output: string;
};

export type ResponseCompletedData = {
  response: StructuredResponseLike;
};

export type ResponseIncompleteData = {
  response: {
    status: "incomplete";
    incomplete_details: {
      reason: ResponseTerminalReason;
    };
  };
};

export type WegentErrorData = {
  message: string;
  code?: string;
};

export type WegentResponseEventName =
  | "response.output_text.delta"
  | "response.output_item.added"
  | "response.function_call_arguments.done"
  | "response.completed"
  | "response.incomplete";
