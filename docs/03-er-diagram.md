# 3. ER Diagram

```mermaid
erDiagram
  Tenant ||--o{ User : has
  Tenant ||--o{ Employee : employs
  Tenant ||--o{ Department : ""
  Tenant ||--o{ Designation : ""
  Tenant ||--o{ OfficeLocation : ""
  Tenant ||--o{ Shift : ""
  Tenant ||--o{ Holiday : ""
  Tenant ||--o{ LeaveType : ""
  Tenant ||--o{ NotificationTemplate : ""
  Tenant ||--o{ OutboundMessage : ""
  Tenant ||--o{ AuditLog : ""
  User ||--o{ UserPermission : granted
  User |o--o| Employee : "linked (manager)"
  Employee }o--o| Department : ""
  Employee }o--o| Designation : ""
  Employee }o--o| Shift : ""
  Employee }o--o| OfficeLocation : ""
  Employee }o--o| Employee : "reports to"
  Employee ||--o{ EmployeeDocument : ""
  Employee ||--o{ AttendanceToken : "WhatsApp links"
  Employee ||--o{ AttendanceEvent : "punch ledger"
  Employee ||--o{ AttendanceDay : "daily projection"
  Employee ||--o{ EmployeeRequest : ""
  EmployeeRequest ||--o{ RequestAction : "approval trail"
  EmployeeRequest }o--o| LeaveType : ""
  Employee ||--o| FaceProfile : "encrypted template"
  Employee ||--o{ FaceVerificationLog : ""
  Employee ||--o{ Notification : "in-app"
  AttendanceEvent |o--o| AttendanceEvent : "voids"

  Tenant { uuid id string slug UK string timezone string employeeCodePrefix int employeeCodeSeq json settings }
  Employee { uuid id string employeeCode "UK per tenant" string aadhaarName string aadhaarEncrypted string aadhaarLast4 string aadhaarHash string phone "UK per tenant" enum status }
  AttendanceEvent { uuid id enum type enum source datetime serverTime datetime effectiveTime date workDate bool accepted int confidence string[] riskFlags uuid requestNonce UK uuid voidsEventId }
  AttendanceDay { uuid employeeId date workDate datetime firstIn datetime lastOut int workedMinutes bool isLate enum status }
  OutboundMessage { uuid id enum channel string templateKey enum status int attempts string dedupeKey UK string providerMessageId UK }
  AuditLog { uuid id string actorLabel string action string entity json before json after }
```

Constraints worth noting: `(tenantId, employeeCode)` and `(tenantId, phone)` unique; `(employeeId, workDate)` unique on `AttendanceDay`; triggers block UPDATE/DELETE on `AttendanceEvent` and `AuditLog`.
