-- Week off requests reuse EmployeeRequest: only a new request type is needed.
ALTER TYPE "RequestType" ADD VALUE IF NOT EXISTS 'WEEK_OFF';
