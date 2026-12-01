// E5-H1 · Composición de documents: el SOF plano que sale del detalle y el PdfScheduler.
import { describe, expect, it } from 'vitest';

import type { RequestDetail } from '@/modules/requests';
import type { AfterCommitTask } from '@/shared/ports/after-commit';
import type { EnqueueOptions, JobPayload, QueueName } from '@/shared/ports/job-queue';
import { makeCtx } from '@tests/support/ctx';

import { createPdfScheduler, toSofSource } from './documents';

describe('createPdfScheduler', () => {
  it('encola documents.render-pdf después del commit, con el usuario y una clave por versión', async () => {
    const tasks: AfterCommitTask[] = [];
    const sent: { queue: QueueName; payload: JobPayload; options?: EnqueueOptions }[] = [];
    const scheduler = createPdfScheduler({
      afterCommit: (task) => {
        tasks.push(task);
      },
      queue: {
        enqueue: (queue, payload, options) => {
          sent.push({ queue, payload, options });
          return Promise.resolve('job-1');
        },
      },
    });
    const ctx = makeCtx();

    scheduler.schedule(ctx, { requestId: 'r-1', version: 4 });

    // Nada se encola hasta que la transacción confirma y corre la tarea.
    expect(sent).toHaveLength(0);
    expect(tasks).toHaveLength(1);
    await tasks[0]?.();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.queue).toBe('documents.render-pdf');
    expect(sent[0]?.payload).toEqual({
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      requestId: 'r-1',
      version: 4,
    });
    expect(sent[0]?.options?.singletonKey).toBe('pdf:r-1:4');
  });
});

describe('toSofSource', () => {
  it('copia lo que el PDF necesita del detalle y descarta lo demás', () => {
    const detail = {
      id: 'r-1',
      docType: 'SOF',
      number: 'SOF-0001',
      status: 'approved',
      displayStatus: 'approved',
      requesterId: 'u-1',
      requesterName: 'Ana',
      closedById: null,
      costCenterLabel: 'Obra',
      equipmentLabel: null,
      reason: 'Motivo',
      currency: 'PEN',
      totalAmount: '10.00',
      version: 3,
      createdAt: '2026-11-20T10:00:00.000Z',
      submittedAt: '2026-11-20T11:00:00.000Z',
      approvedAt: '2026-11-21T11:00:00.000Z',
      pendingStepId: null,
      lines: [
        {
          id: 'l-1',
          lineNo: 1,
          productCode: 'FIL-1',
          description: 'Filtro',
          unit: 'UND',
          quantity: '1.000',
          subtotal: '10.00',
          equipmentLabel: null,
          productId: 'p-1',
          equipmentId: null,
          notes: 'nota',
          unitPrice: '10.0000',
          revision: 2,
          needsReconfirmation: false,
          highlighted: false,
        },
      ],
      timeline: [
        {
          kind: 'step_approved',
          state: 'done',
          at: '2026-11-21T10:00:00.000Z',
          actorId: null,
          actorName: 'Beto',
          comment: null,
          stepName: 'Almacén',
          rule: 'any',
          assigneeNames: [],
          assigneeCount: 0,
          lineNos: [],
          changeType: null,
          negativeCount: 0,
        },
      ],
      correctionNotice: null,
      actions: [],
    } satisfies RequestDetail;

    const source = toSofSource(detail);

    expect(source).toMatchObject({ id: 'r-1', number: 'SOF-0001', status: 'approved', version: 3 });
    expect(source.lines[0]).toEqual({
      lineNo: 1,
      productCode: 'FIL-1',
      description: 'Filtro',
      unit: 'UND',
      quantity: '1.000',
      unitPrice: '10.0000',
      subtotal: '10.00',
      equipmentLabel: null,
      notes: 'nota',
      revision: 2,
    });
    expect(source.timeline[0]).toEqual({
      kind: 'step_approved',
      at: '2026-11-21T10:00:00.000Z',
      actorName: 'Beto',
      comment: null,
      stepName: 'Almacén',
      lineNos: [],
      changeType: null,
    });
  });
});
