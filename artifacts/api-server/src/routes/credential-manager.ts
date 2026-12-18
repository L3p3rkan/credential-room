import { createReadStream } from "node:fs";
import { lstat, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { ZipArchive, type ArchiverError } from "archiver";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import express, { Router, type IRouter } from "express";
import { PDFDocument } from "pdf-lib";
import {
  CreateCredentialBody,
  CreateCredentialParams,
  CreateCredentialResponse,
  CreatePersonBody,
  CreatePersonResponse,
  DeleteCredentialFileParams,
  DeleteCredentialParams,
  DeletePersonParams,
  ExportCredentialPdfsBody,
  GetAuthStatusResponse,
  GetCredentialFileParams,
  GetOverviewResponse,
  GetPersonParams,
  GetPersonResponse,
  ListCredentialsParams,
  ListCredentialsResponse,
  ListCredentialFileHistoryParams,
  ListCredentialFileHistoryResponse,
  ListPeopleResponse,
  LoginBody,
  LoginResponse,
  LogoutResponse,
  ReorderPersonCredentialsBody,
  UpdatePersonBody,
  UpdatePersonParams,
  UpdatePersonResponse,
  UploadCredentialFileParams,
} from "@workspace/api-zod";
import {
  credentialsTable,
  credentialFileHistoryTable,
  db,
  peopleTable,
} from "@workspace/db";
import {
  getCredentialStatus,
  getExpiryDate,
  type CredentialStatus,
} from "../lib/credential-status";
import { isAuthenticated, login, logout, requireAdmin } from "../middlewares/admin-auth";
import type { Response } from "express";

const router: IRouter = Router();
const MAX_PDF_BYTES = 25 * 1024 * 1024;
type IdSchema = {
  safeParse: (
    value: unknown,
  ) =>
    | { success: true; data: { id: number } }
    | { success: false; error: { message: string } };
};

function uploadDirectory(): string {
  return path.resolve(process.env.UPLOAD_DIR ?? "/tmp/credential-manager-uploads");
}

function archiveLabel(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^\.+|[. ]+$/g, "")
    .slice(0, 80) || "credential";
}

function isInsideDirectory(directory: string, filePath: string): boolean {
  const relativePath = path.relative(directory, filePath);
  return relativePath !== ""
    && relativePath !== ".."
    && !relativePath.startsWith(`..${path.sep}`)
    && !path.isAbsolute(relativePath);
}

async function mergePdfFiles(filePaths: string[]): Promise<Buffer> {
  const combined = await PDFDocument.create();
  for (const filePath of filePaths) {
    const source = await PDFDocument.load(await readFile(filePath));
    const pages = await combined.copyPages(source, source.getPageIndices());
    for (const page of pages) combined.addPage(page);
  }
  if (combined.getPageCount() === 0) throw new Error("No pages found in credential PDFs");
  return Buffer.from(await combined.save());
}

function appendArchiveEntry(
  archive: ZipArchive,
  contents: Buffer,
  name: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      archive.removeListener("entry", onEntry);
      archive.removeListener("error", onError);
      archive.removeListener("close", onClose);
    };
    const onEntry = () => {
      cleanup();
      resolve();
    };
    const onError = (error: ArchiverError) => {
      cleanup();
      reject(error);
    };
    const onClose = () => {
      cleanup();
      reject(new Error("Archive closed before the PDF was written"));
    };

    archive.once("entry", onEntry);
    archive.once("error", onError);
    archive.once("close", onClose);
    archive.append(contents, { name });
  });
}

function readId(schema: IdSchema, value: unknown, res: Response): number | null {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return null;
  }
  return parsed.data.id;
}

function formatPerson(
  person: typeof peopleTable.$inferSelect,
  records: (typeof credentialsTable.$inferSelect)[],
) {
  const statuses = records.map((record) =>
    getCredentialStatus(record.issuedDate, record.validForYears),
  );
  const status = !statuses.length
    ? "none"
    : statuses.includes("expired")
      ? "expired"
      : statuses.includes("expiring")
        ? "expiring"
        : "valid";
  const soonestExpiry = records.length
    ? records
        .map((record) => getExpiryDate(record.issuedDate, record.validForYears))
        .sort()[0]
    : null;

  return {
    id: person.id,
    firstName: person.firstName,
    lastName: person.lastName,
    email: person.email,
    position: person.position,
    status,
    credentialCount: records.length,
    soonestExpiry,
  };
}

function formatCredential(record: typeof credentialsTable.$inferSelect) {
  const status: CredentialStatus = getCredentialStatus(
    record.issuedDate,
    record.validForYears,
  );
  return {
    id: record.id,
    personId: record.personId,
    title: record.title,
    issuedDate: record.issuedDate,
    validForYears: record.validForYears,
    expiresOn: getExpiryDate(record.issuedDate, record.validForYears),
    status,
    fileName: record.fileName,
  };
}

router.post("/auth/login", (req, res): void => {
  const parsed = LoginBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  login(req, res);
});

router.get("/auth/me", (_req, res): void => {
  res.json(GetAuthStatusResponse.parse({ authenticated: isAuthenticated(_req) }));
});

router.post("/auth/logout", logout);

router.use(requireAdmin);

router.post("/exports/credential-pdfs", async (req, res): Promise<void> => {
  const parsed = ExportCredentialPdfsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const personIds = [...new Set(parsed.data.personIds)];
  const selectedPeople = await db.select().from(peopleTable)
    .where(inArray(peopleTable.id, personIds));
  if (selectedPeople.length !== personIds.length) {
    res.status(404).json({ error: "One or more selected people no longer exist" });
    return;
  }

  const records = await db.select().from(credentialsTable)
    .where(inArray(credentialsTable.personId, personIds))
    .orderBy(
      asc(credentialsTable.personId),
      asc(credentialsTable.sortOrder),
      asc(credentialsTable.issuedDate),
      asc(credentialsTable.id),
    );
  const recordsByPerson = new Map<number, typeof records>();
  for (const record of records) {
    const personRecords = recordsByPerson.get(record.personId) ?? [];
    personRecords.push(record);
    recordsByPerson.set(record.personId, personRecords);
  }
  if (selectedPeople.some((person) => !recordsByPerson.get(person.id)?.length)
    || records.some((record) => !record.filePath)) {
    res.status(422).json({
      error: "Some selected people have no credentials or missing PDFs. Add credentials or attach their PDFs, or remove them from the selection.",
    });
    return;
  }

  const root = uploadDirectory();
  const files: { filePaths: string[]; archiveName: string }[] = [];
  const peopleById = new Map(selectedPeople.map((person) => [person.id, person]));
  for (const personId of personIds) {
    const person = peopleById.get(personId);
    if (!person) {
      res.status(404).json({ error: "One or more selected people no longer exist" });
      return;
    }
    const personRecords = recordsByPerson.get(person.id) ?? [];
    const filePaths: string[] = [];
    for (const record of personRecords) {
      const filePath = record.filePath ? path.resolve(record.filePath) : "";
      if (!record.filePath || !isInsideDirectory(root, filePath)) {
        res.status(422).json({ error: "A selected credential PDF is unavailable. Re-upload it before exporting." });
        return;
      }

      try {
        const fileInfo = await lstat(filePath);
        if (!fileInfo.isFile()) throw new Error("Credential PDF is not a regular file");
      } catch {
        res.status(422).json({ error: "A selected credential PDF is unavailable. Re-upload it before exporting." });
        return;
      }
      filePaths.push(filePath);
    }

    files.push({
      filePaths,
      archiveName: `${archiveLabel(`${person.lastName}, ${person.firstName}`)} - ${person.id}.pdf`,
    });
  }

  if (!files.length) {
    res.status(422).json({ error: "The selected people have no credential PDFs to export." });
    return;
  }

  try {
    for (const file of files) {
      for (const filePath of file.filePaths) {
        const source = await PDFDocument.load(await readFile(filePath));
        if (source.getPageCount() === 0) throw new Error("Credential PDF has no pages");
      }
    }
  } catch (error) {
    req.log.warn({ err: error }, "A selected credential PDF cannot be combined");
    res.status(422).json({
      error: "A selected PDF cannot be combined. Re-upload it as a standard, unencrypted PDF before exporting.",
    });
    return;
  }

  const archive = new ZipArchive({ zlib: { level: 6 } });
  let archiveErrorHandled = false;
  archive.on("warning", (error) => {
    req.log.error({ err: error }, "Credential PDF export archive warning");
    archive.destroy(error);
  });
  archive.on("error", (error) => {
    archiveErrorHandled = true;
    req.log.error({ err: error }, "Credential PDF export failed");
    if (!res.headersSent) {
      res.status(500).json({ error: "The credential PDFs could not be exported. Please try again." });
    } else {
      res.destroy(error);
    }
  });
  res.on("close", () => {
    if (!res.writableEnded) archive.destroy();
  });

  res.status(200);
  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Content-Disposition", 'attachment; filename="credential-pdfs.zip"');
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  archive.pipe(res);
  try {
    for (const file of files) {
      const combinedPdf = await mergePdfFiles(file.filePaths);
      await appendArchiveEntry(archive, combinedPdf, file.archiveName);
    }
    await archive.finalize();
  } catch (error) {
    if (!archiveErrorHandled) {
      req.log.error({ err: error }, "Credential PDF export failed");
    }
    if (!res.headersSent && !res.destroyed) {
      res.status(500).json({ error: "The credential PDFs could not be exported. Please try again." });
    } else if (!res.destroyed) {
      res.destroy(error instanceof Error ? error : undefined);
    }
  }
});

router.get("/overview", async (_req, res): Promise<void> => {
  const people = await db.select().from(peopleTable);
  const records = await db.select().from(credentialsTable);
  const statusCounts = { valid: 0, expiring: 0, expired: 0 };
  for (const record of records) {
    statusCounts[getCredentialStatus(record.issuedDate, record.validForYears)] += 1;
  }
  res.json(
    GetOverviewResponse.parse({
      people: people.length,
      credentials: records.length,
      ...statusCounts,
    }),
  );
});

router.get("/people", async (_req, res): Promise<void> => {
  const [people, records] = await Promise.all([
    db.select().from(peopleTable).orderBy(asc(peopleTable.lastName), asc(peopleTable.firstName)),
    db.select().from(credentialsTable),
  ]);
  const recordsByPerson = new Map<number, typeof records>();
  for (const record of records) {
    const group = recordsByPerson.get(record.personId) ?? [];
    group.push(record);
    recordsByPerson.set(record.personId, group);
  }
  res.json(ListPeopleResponse.parse(people.map((person) =>
    formatPerson(person, recordsByPerson.get(person.id) ?? []),
  )));
});

router.post("/people", async (req, res): Promise<void> => {
  const parsed = CreatePersonBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [person] = await db.insert(peopleTable).values(parsed.data).returning();
  if (!person) {
    res.status(500).json({ error: "Unable to create person" });
    return;
  }
  res.status(201).json(CreatePersonResponse.parse(formatPerson(person, [])));
});

router.get("/people/:id", async (req, res): Promise<void> => {
  const id = readId(GetPersonParams, req.params, res);
  if (id === null) return;
  const [person] = await db.select().from(peopleTable).where(eq(peopleTable.id, id));
  if (!person) {
    res.status(404).json({ error: "Person not found" });
    return;
  }
  const records = await db.select().from(credentialsTable).where(eq(credentialsTable.personId, id));
  res.json(GetPersonResponse.parse(formatPerson(person, records)));
});

router.patch("/people/:id", async (req, res): Promise<void> => {
  const id = readId(UpdatePersonParams, req.params, res);
  if (id === null) return;
  const parsed = UpdatePersonBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [person] = await db.update(peopleTable).set(parsed.data).where(eq(peopleTable.id, id)).returning();
  if (!person) {
    res.status(404).json({ error: "Person not found" });
    return;
  }
  const records = await db.select().from(credentialsTable).where(eq(credentialsTable.personId, id));
  res.json(UpdatePersonResponse.parse(formatPerson(person, records)));
});

router.delete("/people/:id", async (req, res): Promise<void> => {
  const id = readId(DeletePersonParams, req.params, res);
  if (id === null) return;
  const records = await db.select().from(credentialsTable).where(eq(credentialsTable.personId, id));
  const [person] = await db.delete(peopleTable).where(eq(peopleTable.id, id)).returning();
  if (!person) {
    res.status(404).json({ error: "Person not found" });
    return;
  }
  await Promise.all(records.map(async (record) => {
    if (record.filePath) await unlink(record.filePath).catch(() => undefined);
  }));
  res.sendStatus(204);
});

router.get("/people/:id/credentials", async (req, res): Promise<void> => {
  const id = readId(ListCredentialsParams, req.params, res);
  if (id === null) return;
  const [person] = await db.select().from(peopleTable).where(eq(peopleTable.id, id));
  if (!person) {
    res.status(404).json({ error: "Person not found" });
    return;
  }
  const records = await db.select().from(credentialsTable)
    .where(eq(credentialsTable.personId, id))
    .orderBy(
      asc(credentialsTable.sortOrder),
      asc(credentialsTable.issuedDate),
      asc(credentialsTable.id),
    );
  res.json(ListCredentialsResponse.parse(records.map(formatCredential)));
});

router.put("/people/:id/credentials/order", async (req, res): Promise<void> => {
  const personId = readId(GetPersonParams, req.params, res);
  if (personId === null) return;
  const parsed = ReorderPersonCredentialsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [person] = await db.select({ id: peopleTable.id })
    .from(peopleTable)
    .where(eq(peopleTable.id, personId));
  if (!person) {
    res.status(404).json({ error: "Person not found" });
    return;
  }
  const records = await db.select({ id: credentialsTable.id })
    .from(credentialsTable)
    .where(eq(credentialsTable.personId, personId));
  const existingIds = new Set(records.map((record) => record.id));
  const requestedIds = parsed.data.credentialIds;
  if (
    requestedIds.length !== records.length
    || new Set(requestedIds).size !== requestedIds.length
    || requestedIds.some((credentialId) => !existingIds.has(credentialId))
  ) {
    res.status(400).json({ error: "Order must include each of this person's credentials exactly once" });
    return;
  }
  await db.transaction(async (tx) => {
    for (const [sortOrder, credentialId] of requestedIds.entries()) {
      await tx.update(credentialsTable)
        .set({ sortOrder })
        .where(and(
          eq(credentialsTable.id, credentialId),
          eq(credentialsTable.personId, personId),
        ));
    }
  });
  res.sendStatus(204);
});

router.get("/people/:id/credential-file-history", async (req, res): Promise<void> => {
  const personId = readId(ListCredentialFileHistoryParams, req.params, res);
  if (personId === null) return;
  const [person] = await db.select({ id: peopleTable.id }).from(peopleTable)
    .where(eq(peopleTable.id, personId));
  if (!person) {
    res.status(404).json({ error: "Person not found" });
    return;
  }
  const entries = await db.select().from(credentialFileHistoryTable)
    .where(eq(credentialFileHistoryTable.personId, personId))
    .orderBy(desc(credentialFileHistoryTable.changedAt), desc(credentialFileHistoryTable.id));
  res.json(ListCredentialFileHistoryResponse.parse(entries));
});
router.post("/people/:id/credentials", async (req, res): Promise<void> => {
  const personId = readId(CreateCredentialParams, req.params, res);
  if (personId === null) return;
  const parsed = CreateCredentialBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [person] = await db.select().from(peopleTable).where(eq(peopleTable.id, personId));
  if (!person) {
    res.status(404).json({ error: "Person not found" });
    return;
  }
  const [lastRecord] = await db.select({ sortOrder: credentialsTable.sortOrder })
    .from(credentialsTable)
    .where(eq(credentialsTable.personId, personId))
    .orderBy(desc(credentialsTable.sortOrder), desc(credentialsTable.id))
    .limit(1);
  const [record] = await db.insert(credentialsTable).values({
    personId,
    title: parsed.data.title,
    issuedDate: parsed.data.issuedDate.toISOString().slice(0, 10),
    validForYears: parsed.data.validForYears,
    sortOrder: (lastRecord?.sortOrder ?? -1) + 1,
  }).returning();
  if (!record) {
    res.status(500).json({ error: "Unable to create credential" });
    return;
  }
  res.status(201).json(CreateCredentialResponse.parse(formatCredential(record)));
});

router.delete("/credentials/:id", async (req, res): Promise<void> => {
  const id = readId(DeleteCredentialParams, req.params, res);
  if (id === null) return;
  const record = await db.transaction(async (tx) => {
    const [existing] = await tx.select().from(credentialsTable)
      .where(eq(credentialsTable.id, id))
      .for("update");
    if (!existing) return null;
    if (existing.filePath || existing.fileName) {
      await tx.insert(credentialFileHistoryTable).values({
        personId: existing.personId,
        credentialId: existing.id,
        credentialTitle: existing.title,
        action: "removed",
        fileName: existing.fileName ?? path.basename(existing.filePath ?? `credential-${id}.pdf`),
      });
    }
    const [deleted] = await tx.delete(credentialsTable)
      .where(eq(credentialsTable.id, id))
      .returning();
    return deleted ?? null;
  });
  if (!record) {
    res.status(404).json({ error: "Credential not found" });
    return;
  }
  if (record.filePath) await unlink(record.filePath).catch(() => undefined);
  res.sendStatus(204);
});

router.put(
  "/credentials/:id/file",
  express.raw({ type: "application/pdf", limit: MAX_PDF_BYTES }),
  async (req, res): Promise<void> => {
    const id = readId(UploadCredentialFileParams, req.params, res);
    if (id === null) return;
    const [record] = await db.select().from(credentialsTable).where(eq(credentialsTable.id, id));
    if (!record) {
      res.status(404).json({ error: "Credential not found" });
      return;
    }
    if (!Buffer.isBuffer(req.body) || !req.body.subarray(0, 5).equals(Buffer.from("%PDF-"))) {
      res.status(400).json({ error: "Upload a valid PDF document" });
      return;
    }
    if (req.body.byteLength > MAX_PDF_BYTES) {
      res.status(413).json({ error: "PDF must be 25 MB or smaller" });
      return;
    }
    const folder = uploadDirectory();
    await mkdir(folder, { recursive: true });
    const filePath = path.join(folder, `${id}.pdf`);
    await writeFile(filePath, req.body);
    const fileName = `credential-${id}.pdf`;
    await db.transaction(async (tx) => {
      await tx.update(credentialsTable)
        .set({ filePath, fileName })
        .where(eq(credentialsTable.id, id));
      await tx.insert(credentialFileHistoryTable).values({
        personId: record.personId,
        credentialId: record.id,
        credentialTitle: record.title,
        action: record.filePath || record.fileName ? "replaced" : "added",
        fileName,
      });
    });
    res.sendStatus(204);
  },
);

router.delete("/credentials/:id/file", async (req, res): Promise<void> => {
  const id = readId(DeleteCredentialFileParams, req.params, res);
  if (id === null) return;
  const record = await db.transaction(async (tx) => {
    const [existing] = await tx.select().from(credentialsTable)
      .where(eq(credentialsTable.id, id))
      .for("update");
    if (!existing) return null;
    if (existing.filePath || existing.fileName) {
      await tx.insert(credentialFileHistoryTable).values({
        personId: existing.personId,
        credentialId: existing.id,
        credentialTitle: existing.title,
        action: "removed",
        fileName: existing.fileName ?? path.basename(existing.filePath ?? `credential-${id}.pdf`),
      });
      await tx.update(credentialsTable)
        .set({ filePath: null, fileName: null })
        .where(eq(credentialsTable.id, id));
    }
    return existing;
  });
  if (!record) {
    res.status(404).json({ error: "Credential not found" });
    return;
  }
  if (record.filePath) await unlink(record.filePath).catch(() => undefined);
  res.sendStatus(204);
});

router.get("/credentials/:id/file", async (req, res): Promise<void> => {
  const id = readId(GetCredentialFileParams, req.params, res);
  if (id === null) return;
  const [record] = await db.select().from(credentialsTable).where(eq(credentialsTable.id, id));
  if (!record?.filePath) {
    res.status(404).json({ error: "PDF not found" });
    return;
  }
  const safeName = path.basename(record.fileName ?? `credential-${id}.pdf`).replace(/[\r\n"]/g, "_");
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${safeName}"`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  createReadStream(record.filePath)
    .on("error", (error) => {
      req.log.warn({ credentialId: id, err: error }, "Stored credential PDF could not be opened");
      if (!res.headersSent) res.status(404).json({ error: "PDF not found" });
      else res.destroy();
    })
    .pipe(res);
});

export default router;
