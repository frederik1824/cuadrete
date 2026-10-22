export function invoiceReturnState(input: { status: string; total?: number; credited?: number; type?: string }): 'full' | 'partial' | 'none';
