-- Attendance history must never be lost or silently rewritten.
CREATE OR REPLACE FUNCTION hrm_block_attendance_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'AttendanceEvent rows are append-only (% blocked)', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER attendance_event_no_update BEFORE UPDATE ON "AttendanceEvent"
  FOR EACH ROW EXECUTE FUNCTION hrm_block_attendance_mutation();
CREATE TRIGGER attendance_event_no_delete BEFORE DELETE ON "AttendanceEvent"
  FOR EACH ROW EXECUTE FUNCTION hrm_block_attendance_mutation();

-- Audit log is append-only too.
CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION hrm_block_attendance_mutation();
CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION hrm_block_attendance_mutation();
