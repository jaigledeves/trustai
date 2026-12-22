import { ConflictException } from "@nestjs/common";
import { RecordChangedError } from "../../ports/trust-record-repository.port";

/** For `.catch()`: a draft that changed mid-request is a 409, like any other invalid transition. */
export function rethrowRecordChanged(err: unknown): never {
  if (err instanceof RecordChangedError) {
    throw new ConflictException(err.message);
  }
  throw err;
}
