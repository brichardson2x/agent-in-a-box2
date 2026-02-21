export function acknowledgmentComment(): string {
  return 'Message received, working on it... 🤖';
}

export function agentFailedComment(error: string): string {
  return `Agent encountered an error and could not complete the task. Error: ${error}. Please review and try again.`;
}

export function unexpectedErrorComment(): string {
  return 'Agent encountered an unexpected error and could not complete the task. Please review and try again.';
}
