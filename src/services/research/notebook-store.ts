import { randomUUID } from "node:crypto";
import { AppError } from "../../lib/errors.js";
import { sqliteTransaction } from "../../lib/sqlite-transaction.js";
import type { DatabaseSync } from "node:sqlite";
import type { NotebookDocuments, NotebookMetadata, ResearchActor } from "../../domain/research/types.js";
import type { ResearchOverview } from "../../domain/research/research-overview.js";
import { principal } from "../../domain/research/access.js";
export type NotebookKind = keyof NotebookDocuments;
export type NotebookChange = {kind:NotebookKind;before:NotebookDocuments[NotebookKind]|null;after:NotebookDocuments[NotebookKind]|null;actor:ResearchActor|null;context?:{reason?:string;causedBy?:string|null}};
export type NotebookSaveOptions = {id?:string;expectedRevision?:number|null;context?:NotebookChange["context"]};
// Match String.trim() for older records whose text was stored verbatim.
const whitespace = "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff";
export class NotebookStore {
  constructor(public db:DatabaseSync, public projectId:string, public onChange:((change:NotebookChange)=>void)|null = null) {
    db.exec(`CREATE TABLE IF NOT EXISTS research_documents(project_id TEXT NOT NULL,kind TEXT NOT NULL,id TEXT NOT NULL,revision INTEGER NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(project_id,kind,id));
      CREATE TABLE IF NOT EXISTS research_document_versions(project_id TEXT NOT NULL,kind TEXT NOT NULL,id TEXT NOT NULL,revision INTEGER NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(project_id,kind,id,revision));
      CREATE INDEX IF NOT EXISTS research_documents_overview_actions ON research_documents(project_id)
        WHERE kind='record' AND json_extract(payload,'$.status')<>'cancelled' AND json_array_length(payload,'$.actions')>0;
      CREATE INDEX IF NOT EXISTS research_documents_overview_schedule ON research_documents(project_id,julianday(json_extract(payload,'$.scheduledAt')))
        WHERE kind='record' AND json_extract(payload,'$.status')='planned';
      CREATE INDEX IF NOT EXISTS research_documents_overview_reviews ON research_documents(project_id,json_extract(payload,'$.updatedAt'))
        WHERE kind='record' AND json_extract(payload,'$.status')<>'cancelled' AND json_extract(payload,'$.type')='experimentReview';`);
  }
  list<K extends NotebookKind>(kind:K):NotebookDocuments[K][] { return this.db.prepare("SELECT payload FROM research_documents WHERE project_id=? AND kind=? ORDER BY rowid DESC").all(this.projectId, kind).map(row => JSON.parse(String(row.payload)) as NotebookDocuments[K]); }
  overviewRecords(now: string) {
    const hasRecords = Boolean(this.db.prepare("SELECT 1 FROM research_documents WHERE project_id=? AND kind='record' LIMIT 1").get(this.projectId));
    const actions: ResearchOverview["actions"] = this.db.prepare(`
      SELECT json_extract(action.value,'$.id') AS actionId, record.id, record.revision,
        json_extract(action.value,'$.text') AS text, json_extract(action.value,'$.assignee') AS assignee,
        json_extract(action.value,'$.dueDate') AS dueDate
      FROM research_documents AS record, json_each(record.payload,'$.actions') AS action
      WHERE record.project_id=? AND record.kind='record'
        AND json_extract(record.payload,'$.status')<>'cancelled' AND json_array_length(record.payload,'$.actions')>0
        AND json_extract(action.value,'$.status')='open' AND actionId<>''
      ORDER BY dueDate IS NULL, dueDate, record.rowid DESC, action.key
      LIMIT 5
    `).all(this.projectId).map(row => ({
      id: String(row.actionId), recordId: String(row.id), revision: Number(row.revision),
      text: String(row.text), assignee: String(row.assignee), dueDate: row.dueDate === null ? null : String(row.dueDate),
    }));
    const upcoming: ResearchOverview["upcoming"] = this.db.prepare(`
      SELECT id, json_extract(payload,'$.title') AS title, json_extract(payload,'$.scheduledAt') AS scheduledAt
      FROM research_documents
      WHERE project_id=? AND kind='record' AND json_extract(payload,'$.status')='planned'
        AND julianday(json_extract(payload,'$.scheduledAt'))>=julianday(?)
      ORDER BY julianday(json_extract(payload,'$.scheduledAt')), rowid DESC
      LIMIT 2
    `).all(this.projectId, now).map(row => ({ id: String(row.id), title: String(row.title), scheduledAt: String(row.scheduledAt) }));
    const reviews = this.db.prepare(`
      SELECT id, json_extract(payload,'$.title') AS title, json_extract(payload,'$.updatedAt') AS updatedAt,
        coalesce((SELECT value FROM json_each(payload,'$.decisions') WHERE trim(value,?)<>'' ORDER BY key LIMIT 1),
          json_extract(payload,'$.body')) AS summary
      FROM research_documents
      WHERE project_id=? AND kind='record' AND json_extract(payload,'$.status')<>'cancelled'
        AND json_extract(payload,'$.type')='experimentReview' AND trim(summary,?)<>''
      ORDER BY json_extract(payload,'$.updatedAt') DESC, rowid DESC
      LIMIT 2
    `).all(whitespace, this.projectId, whitespace).map(row => ({
      id: String(row.id), title: String(row.title), summary: String(row.summary), updatedAt: String(row.updatedAt),
    }));
    return { hasRecords, actions, upcoming, reviews };
  }
  get<K extends NotebookKind>(kind:K, id:string):NotebookDocuments[K] {
    const row = this.db.prepare("SELECT payload FROM research_documents WHERE project_id=? AND kind=? AND id=?").get(this.projectId, kind, id);
    if (!row) throw new AppError("RESEARCH_OBJECT_NOT_FOUND", "研究对象不存在。", { status: 404 });
    return JSON.parse(String(row.payload)) as NotebookDocuments[K];
  }
  save<K extends NotebookKind>(kind:K, input:Omit<NotebookDocuments[K],keyof NotebookMetadata>, actor:ResearchActor, { id = randomUUID(), expectedRevision = null, context = {} }:NotebookSaveOptions = {}):NotebookDocuments[K] {
    const now = new Date().toISOString();
    const previous = expectedRevision === null ? null : this.get(kind, id);
    if (previous && previous.revision !== expectedRevision) throw new AppError("RESEARCH_REVISION_CONFLICT", "内容已被修改，请重新载入后编辑。", { status: 409 });
    const user=actor.user??{id:principal(actor),displayName:actor.name};
    const doc = { ...input, id, revision: (previous?.revision ?? 0) + 1, createdAt: previous?.createdAt ?? now,
      updatedAt: now, author: previous?.author ?? { id: user.id, name: user.displayName ?? user.username }, updatedBy: user.id } as NotebookDocuments[K];
    return sqliteTransaction(this.db, () => {
      if (previous) {
        const changed = this.db.prepare("UPDATE research_documents SET revision=?,payload=? WHERE project_id=? AND kind=? AND id=? AND revision=?").run(doc.revision, JSON.stringify(doc), this.projectId, kind, id, expectedRevision);
        if (!changed.changes) throw new AppError("RESEARCH_REVISION_CONFLICT", "内容版本冲突。", { status: 409 });
      } else this.db.prepare("INSERT INTO research_documents(project_id,kind,id,revision,payload) VALUES(?,?,?,?,?)").run(this.projectId, kind, id, doc.revision, JSON.stringify(doc));
      this.db.prepare("INSERT INTO research_document_versions(project_id,kind,id,revision,payload) VALUES(?,?,?,?,?)").run(this.projectId, kind, id, doc.revision, JSON.stringify(doc));
      this.onChange?.({ kind, before: previous, after: doc, actor, context });
      return doc;
    });
  }
  versions<K extends NotebookKind>(kind:K, id:string):NotebookDocuments[K][] { this.get(kind, id); return this.db.prepare("SELECT payload FROM research_document_versions WHERE project_id=? AND kind=? AND id=? ORDER BY revision DESC").all(this.projectId, kind, id).map(row => JSON.parse(String(row.payload)) as NotebookDocuments[K]); }
  version<K extends NotebookKind>(kind:K, id:string, revision:number):NotebookDocuments[K] {
    this.get(kind, id);
    const row = this.db.prepare("SELECT payload FROM research_document_versions WHERE project_id=? AND kind=? AND id=? AND revision=?").get(this.projectId, kind, id, revision);
    if (!row) throw new AppError("RESEARCH_REVISION_NOT_FOUND", "记录修订不存在。", { status: 404 });
    return JSON.parse(String(row.payload)) as NotebookDocuments[K];
  }
  remove(kind:NotebookKind, id:string, expectedRevision:number, actor:ResearchActor|null = null) {
    const before = this.get(kind, id);
    return sqliteTransaction(this.db, () => {
      const result = this.db.prepare("DELETE FROM research_documents WHERE project_id=? AND kind=? AND id=? AND revision=?").run(this.projectId, kind, id, expectedRevision);
      if (!result.changes) throw new AppError("RESEARCH_REVISION_CONFLICT", "内容版本冲突。", { status: 409 });
      this.onChange?.({ kind, before, after: null, actor });
      return { deleted: true, id };
    });
  }
}
