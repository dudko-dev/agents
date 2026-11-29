// The worker as Lambda functions: an SQS event source mapping polls a queue and invokes the
// function with a batch of its messages; this hands each to the worker (worker.ts) and tells
// Lambda which ones are NOT done (`batchItemFailures` - the mapping must have
// `ReportBatchItemFailures` on, or one message that is to come back would bring its whole batch
// back). Nothing else can invoke the function: it has no URL, and no permission lets another
// principal call it (deploy/terraform).
//
//   done / drop    not reported: Lambda deletes the message;
//   retry / busy   reported as a failure - after its visibility was set to the verdict's delay,
//                  so it comes back THEN and not when the queue's own visibility timeout (the
//                  whole length of an invocation) runs out.
//
// The receive count is Lambda's and the queue's business (`maxReceiveCount`, the dead-letter
// queue); a phase's attempts are counted in DynamoDB (worker.ts).
//
// An invocation ends at the function's timeout whatever it is doing: the attempt is told when
// (`deadlineAt`) and gives its run up before - the message comes back and the next attempt
// resumes from the journal.
import { ChangeMessageVisibilityCommand, type SQSClient } from '@aws-sdk/client-sqs'
import type { Context, SQSBatchResponse, SQSEvent, SQSRecord } from 'aws-lambda'
import { errorMessage, silentLogger, type ILogger } from 'swarm-shared'
import { visibilityOf } from './poller.ts'
import type { QueueName } from './queue.ts'
import type { IWorker } from './worker.ts'

export interface ISqsHandlerDeps {
  worker: IWorker
  sqs: SQSClient
  // The queues' URLs: a record's queue is found by its name (the end of its ARN and of its URL).
  urls: Record<QueueName, string>
  log?: ILogger
  now?: () => number
}

// The queue a record came from: the URL whose last segment is the ARN's.
export const queueUrlOf = (arn: string, urls: Record<QueueName, string>): string | undefined => {
  const name = arn.slice(arn.lastIndexOf(':') + 1)
  return Object.values(urls).find((url) => url.slice(url.lastIndexOf('/') + 1) === name)
}

export type SqsHandler = (event: SQSEvent, context: Context) => Promise<SQSBatchResponse>

export const createSqsHandler = (deps: ISqsHandlerDeps): SqsHandler => {
  const log = deps.log ?? silentLogger
  const now = deps.now ?? Date.now
  const one = async (record: SQSRecord, deadlineAt: number): Promise<boolean> => {
    const verdict = await deps.worker.handle({
      body: record.body,
      receiveCount: Number(record.attributes?.ApproximateReceiveCount ?? 1) || 1,
      deadlineAt,
    })
    if (verdict.kind === 'done' || verdict.kind === 'drop') return true
    const QueueUrl = queueUrlOf(record.eventSourceARN, deps.urls)
    if (QueueUrl) {
      await deps.sqs
        .send(
          new ChangeMessageVisibilityCommand({
            QueueUrl,
            ReceiptHandle: record.receiptHandle,
            VisibilityTimeout: visibilityOf(verdict.delayMs),
          }),
        )
        .catch((err) =>
          // It comes back anyway - when the queue's own visibility timeout runs out.
          log.warn("a message's delay could not be set", { error: errorMessage(err) }),
        )
    }
    return false
  }
  return async (event, context) => {
    const deadlineAt = now() + context.getRemainingTimeInMillis()
    const results = await Promise.all(
      event.Records.map(async (record) => {
        try {
          return (await one(record, deadlineAt)) ? undefined : record.messageId
        } catch (err) {
          log.error('a record failed outside the worker', { error: errorMessage(err) })
          return record.messageId
        }
      }),
    )
    return {
      batchItemFailures: results
        .filter((id): id is string => id !== undefined)
        .map((itemIdentifier) => ({ itemIdentifier })),
    }
  }
}
