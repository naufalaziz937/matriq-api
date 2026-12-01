const { Op } = require("sequelize");
const XLSX = require("xlsx");
const { Question, User } = require("../models");
const { sequelize } = require("../config/database");
const notifications = require("../services/notification.service");
const { findCategory } = require("../services/contentCategory.service");

const SUBTEST_ITEMS = require("../config/subtests");
const SUBTESTS = new Set(SUBTEST_ITEMS.map((item) => item.code));
const SUBTEST_LABELS = Object.fromEntries(
  SUBTEST_ITEMS.map((item) => [item.code, item.name]),
);
const DIFFICULTIES = new Set(["easy", "medium", "hard"]);
const STATUSES = new Set(["draft", "active", "review", "rejected"]);
const OPTION_KEYS = ["A", "B", "C", "D", "E"];
const creator = [
  {
    model: User,
    as: "created_by",
    attributes: ["user_id", "nama", "role", "foto_profile"],
  },
];

function invalid(message) {
  return { success: false, message };
}
function positiveId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}
function normalizeIds(values) {
  if (!Array.isArray(values) || !values.length || values.length > 500)
    return null;
  const ids = [...new Set(values.map(positiveId))];
  return ids.length === values.length && ids.every(Boolean) ? ids : null;
}
function questionFilterWhere(filters = {}) {
  const search = String(filters.search ?? "")
    .trim()
    .slice(0, 200);
  const subtest = String(filters.subtest ?? "")
    .trim()
    .toUpperCase();
  const difficulty = String(filters.difficulty ?? "")
    .trim()
    .toLowerCase();
  const status = String(filters.status ?? "")
    .trim()
    .toLowerCase();
  const category = String(filters.category ?? "").trim();
  if (subtest && !SUBTESTS.has(subtest))
    return { error: "Filter subtes tidak valid" };
  if (
    difficulty &&
    !DIFFICULTIES.has(difficulty) &&
    !["1", "2", "3", "4"].includes(difficulty)
  )
    return { error: "Filter kesulitan tidak valid" };
  if (status && !STATUSES.has(status))
    return { error: "Filter status tidak valid" };
  const where = {};
  if (subtest) where.subtest = subtest;
  if (difficulty) {
    if (["1", "2", "3", "4"].includes(difficulty))
      where.difficulty_level = Number(difficulty);
    else where.difficulty = difficulty;
  }
  if (status) where.status = status;
  if (category) {
    const categoryId = Number(category);
    if (Number.isSafeInteger(categoryId) && categoryId > 0)
      where.category_id = categoryId;
    else where.category = category;
  }
  if (search) {
    const matchingSubtests = Object.entries(SUBTEST_LABELS)
      .filter(
        ([code, label]) =>
          code.toLowerCase().includes(search.toLowerCase()) ||
          label.toLowerCase().includes(search.toLowerCase()),
      )
      .map(([code]) => code);
    where[Op.or] = [
      { question: { [Op.iLike]: `%${search}%` } },
      { category: { [Op.iLike]: `%${search}%` } },
      ...(matchingSubtests.length
        ? [{ subtest: { [Op.in]: matchingSubtests } }]
        : []),
    ];
  }
  return {
    where,
    hasFilters: Boolean(search || subtest || difficulty || status || category),
  };
}
function validateQuestion(input) {
  const question = String(input.question ?? "").trim();
  const subtest = String(input.subtest ?? "")
    .trim()
    .toUpperCase();
  const category = String(input.category ?? "").trim();
  const difficulty = String(input.difficulty ?? "")
    .trim()
    .toLowerCase();
  const difficultyLevel = Number(
    input.difficulty_level ?? { easy: 1, medium: 2, hard: 3 }[difficulty],
  );
  const explanation = String(input.explanation ?? "").trim();
  const questionImage =
    input.question_image_url == null || input.question_image_url === ""
      ? null
      : String(input.question_image_url).trim();
  const explanationImage =
    input.explanation_image_url == null || input.explanation_image_url === ""
      ? null
      : String(input.explanation_image_url).trim();
  const status = String(input.status ?? "draft")
    .trim()
    .toLowerCase();
  const correctAnswer = String(input.correct_answer ?? "")
    .trim()
    .toUpperCase();
  const options = input.options;

  if (question.length < 5 || question.length > 10000)
    return { error: "Pertanyaan harus berisi 5–10000 karakter" };
  if (!SUBTESTS.has(subtest)) return { error: "Subtes tidak valid" };
  if (!category || category.length > 100)
    return { error: "Kategori wajib diisi (maksimal 100 karakter)" };
  if (!DIFFICULTIES.has(difficulty))
    return { error: "Tingkat kesulitan tidak valid" };
  if (
    !Number.isInteger(difficultyLevel) ||
    difficultyLevel < 1 ||
    difficultyLevel > 4
  )
    return { error: "Level latihan harus 1–4" };
  if (!STATUSES.has(status)) return { error: "Status tidak valid" };
  if (!Array.isArray(options) || options.length !== 5)
    return { error: "Pilihan jawaban harus A sampai E" };
  const normalizedOptions = options.map((option) => ({
    key: String(option?.key ?? "")
      .trim()
      .toUpperCase(),
    text: String(option?.text ?? "").trim(),
  }));
  if (
    normalizedOptions.some(
      (option, index) =>
        option.key !== OPTION_KEYS[index] ||
        !option.text ||
        option.text.length > 3000,
    )
  ) {
    return { error: "Setiap pilihan A–E wajib diisi (maksimal 3000 karakter)" };
  }
  if (!OPTION_KEYS.includes(correctAnswer))
    return { error: "Jawaban benar harus salah satu dari A–E" };
  if (!explanation || explanation.length > 10000)
    return { error: "Pembahasan wajib diisi (maksimal 10000 karakter)" };
  for (const image of [questionImage, explanationImage])
    if (image) {
      try {
        const url = new URL(image);
        if (
          url.protocol !== "https:" ||
          url.hostname !== "res.cloudinary.com" ||
          image.length > 2048
        )
          return {
            error: "Gambar harus berupa URL Cloudinary HTTPS yang valid.",
          };
      } catch {
        return { error: "URL gambar tidak valid." };
      }
    }

  return {
    value: {
      question,
      question_type: "multiple_choice",
      subtest,
      category,
      difficulty:
        difficultyLevel === 1
          ? "easy"
          : difficultyLevel === 2
            ? "medium"
            : "hard",
      difficulty_level: difficultyLevel,
      options: normalizedOptions,
      correct_answer: correctAnswer,
      explanation,
      question_image_url: questionImage,
      explanation_image_url: explanationImage,
      status,
    },
  };
}
async function categoryError(value) {
  const category = await findCategory(value.subtest, value.category);
  if (!category) return "Kategori tidak tersedia untuk subtes yang dipilih.";
  if (value.category_id && Number(value.category_id) !== Number(category.id))
    return "Kategori tidak sesuai dengan subtes yang dipilih.";
  value.category = category.name;
  value.category_id = category.id;
  return null;
}

async function categories() {
  return sequelize.query(
    `SELECT c.id,c.subtest,c.name,COUNT(q.id)::int AS question_count
    FROM content_categories c LEFT JOIN questions q ON q.category_id=c.id
    WHERE c.archived_at IS NULL GROUP BY c.id ORDER BY c.subtest,c.name`,
    { type: require("sequelize").QueryTypes.SELECT },
  );
}

async function getQuestions(req, res) {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(
      100,
      Math.max(1, Number.parseInt(req.query.limit, 10) || 10),
    );
    const filter = questionFilterWhere(req.query);
    if (filter.error) return res.status(400).json(invalid(filter.error));
    const where = filter.where;
    const subtest = String(req.query.subtest ?? "").toUpperCase();
    const [{ count, rows }, categoryList] = await Promise.all([
      Question.findAndCountAll({
        where,
        include: creator,
        order: [
          ["created_at", "DESC"],
          ["id", "DESC"],
        ],
        limit,
        offset: (page - 1) * limit,
      }),
      categories(),
    ]);
    return res.json({
      success: true,
      data: rows,
      categories: categoryList,
      pagination: {
        page,
        limit,
        total: count,
        total_pages: Math.ceil(count / limit),
      },
    });
  } catch (error) {
    console.error("GET QUESTIONS ERROR:", error);
    return res.status(500).json(invalid("Gagal memuat Bank Soal"));
  }
}

async function getSummary(req, res) {
  try {
    const [total, active, draft, review] = await Promise.all([
      Question.count(),
      Question.count({ where: { status: "active" } }),
      Question.count({ where: { status: "draft" } }),
      Question.count({ where: { status: "review" } }),
    ]);
    return res.json({ success: true, data: { total, active, draft, review } });
  } catch (error) {
    console.error("GET QUESTION SUMMARY ERROR:", error);
    return res.status(500).json(invalid("Gagal memuat ringkasan Bank Soal"));
  }
}

async function getQuestionById(req, res) {
  const id = positiveId(req.params.id);
  if (!id) return res.status(400).json(invalid("ID soal tidak valid"));
  try {
    const question = await Question.findByPk(id, { include: creator });
    if (!question) return res.status(404).json(invalid("Soal tidak ditemukan"));
    return res.json({ success: true, data: question });
  } catch (error) {
    console.error("GET QUESTION ERROR:", error);
    return res.status(500).json(invalid("Gagal memuat detail soal"));
  }
}

async function createQuestion(req, res) {
  const defaultStatus =
    await require("../services/settings.service").getSettingValue(
      "admin_question_default_status",
      "active",
    );
  const result = validateQuestion({
    status: defaultStatus,
    ...(req.body ?? {}),
  });
  if (result.error) return res.status(400).json(invalid(result.error));
  if (!["draft", "active"].includes(result.value.status))
    return res
      .status(400)
      .json(invalid("Admin hanya dapat membuat soal draft atau aktif"));
  try {
    const issue = await categoryError(result.value);
    if (issue) return res.status(400).json(invalid(issue));
    const question = await Question.create({
      ...result.value,
      created_by_id: req.user.user_id,
    });
    const saved = await Question.findByPk(question.id, { include: creator });
    return res
      .status(201)
      .json({ success: true, message: "Soal berhasil dibuat", data: saved });
  } catch (error) {
    console.error("CREATE QUESTION ERROR:", error);
    return res.status(500).json(invalid("Gagal membuat soal"));
  }
}

async function updateQuestion(req, res) {
  const id = positiveId(req.params.id);
  if (!id) return res.status(400).json(invalid("ID soal tidak valid"));
  try {
    const question = await Question.findByPk(id);
    if (!question) return res.status(404).json(invalid("Soal tidak ditemukan"));
    const result = validateQuestion({
      ...question.toJSON(),
      ...(req.body ?? {}),
    });
    if (result.error) return res.status(400).json(invalid(result.error));
    const issue = await categoryError(result.value);
    if (issue) return res.status(400).json(invalid(issue));
    await question.update(result.value);
    const saved = await Question.findByPk(id, { include: creator });
    return res.json({
      success: true,
      message: "Soal berhasil diperbarui",
      data: saved,
    });
  } catch (error) {
    console.error("UPDATE QUESTION ERROR:", error);
    return res.status(500).json(invalid("Gagal memperbarui soal"));
  }
}

async function deleteQuestion(req, res) {
  const id = positiveId(req.params.id);
  if (!id) return res.status(400).json(invalid("ID soal tidak valid"));
  try {
    const blocked = await sequelize.query(
      "SELECT COUNT(*)::int AS count FROM practice_answers WHERE question_id=:id",
      { replacements: { id }, type: require("sequelize").QueryTypes.SELECT },
    );
    if (Number(blocked[0]?.count))
      return res
        .status(409)
        .json(
          invalid(
            `Soal tidak dapat dihapus karena memiliki ${blocked[0].count} catatan latihan.`,
          ),
        );
    const deleted = await Question.destroy({ where: { id } });
    if (!deleted) return res.status(404).json(invalid("Soal tidak ditemukan"));
    return res.json({ success: true, message: "Soal berhasil dihapus" });
  } catch (error) {
    console.error("DELETE QUESTION ERROR:", error);
    return res.status(500).json(invalid("Gagal menghapus soal"));
  }
}

async function bulkDeleteQuestions(req, res) {
  const selection = String(req.body?.selection || "");
  let where;
  if (selection === "ids") {
    const ids = normalizeIds(req.body?.ids);
    if (!ids)
      return res
        .status(400)
        .json(
          invalid("Pilih minimal satu dan maksimal 500 ID soal yang valid."),
        );
    where = { id: { [Op.in]: ids } };
  } else if (selection === "filter") {
    const filter = questionFilterWhere(req.body?.filters);
    if (filter.error) return res.status(400).json(invalid(filter.error));
    if (!filter.hasFilters)
      return res
        .status(400)
        .json(
          invalid(
            "Bulk delete berdasarkan filter memerlukan minimal satu filter aktif.",
          ),
        );
    where = filter.where;
  } else if (selection === "all") {
    if (req.body?.confirmation !== "HAPUS")
      return res
        .status(400)
        .json(
          invalid(
            "Konfirmasi HAPUS diperlukan untuk menghapus seluruh Bank Soal.",
          ),
        );
    where = {};
  } else
    return res.status(400).json(invalid("Cakupan bulk delete tidak valid."));

  try {
    const candidates = await Question.findAll({
      where,
      attributes: ["id"],
      raw: true,
    });
    const ids = candidates.map((item) => Number(item.id));
    if (!ids.length)
      return res
        .status(404)
        .json(invalid("Tidak ada soal yang sesuai dengan cakupan pilihan."));
    const [dependency] = await sequelize.query(
      "SELECT COUNT(*)::int AS records, COUNT(DISTINCT question_id)::int AS questions FROM practice_answers WHERE question_id IN (:ids)",
      { replacements: { ids }, type: require("sequelize").QueryTypes.SELECT },
    );
    if (Number(dependency.questions))
      return res
        .status(409)
        .json({
          success: false,
          message: `${dependency.questions} soal tidak dapat dihapus karena memiliki riwayat latihan.`,
          data: {
            blocked_questions: Number(dependency.questions),
            history_records: Number(dependency.records),
          },
        });
    const deleted = await sequelize.transaction((transaction) =>
      Question.destroy({ where: { id: { [Op.in]: ids } }, transaction }),
    );
    return res.json({
      success: true,
      message: `${deleted} soal berhasil dihapus.`,
      data: { deleted },
    });
  } catch (error) {
    console.error("BULK DELETE QUESTIONS ERROR:", error);
    return res.status(500).json(invalid("Gagal menghapus soal."));
  }
}

// ─── Template columns definition ──────────────────────────────────────────────
const TEMPLATE_COLUMNS = [
  {
    col: "subtest",
    header: "subtest",
    example: "PU",
    note: "Kode subtes: PU, PPU, PBM, PK, LBI, LBE, PM",
  },
  {
    col: "category",
    header: "category",
    example: "Penalaran Deduktif",
    note: "Kategori soal (maks 100 karakter)",
  },
  {
    col: "difficulty_level",
    header: "difficulty_level",
    example: 2,
    note: "1=Fundamental, 2=Intermediate, 3=Advanced, 4=Mastery",
  },
  {
    col: "question",
    header: "question",
    example: "Jika A > B dan B > C, maka?",
    note: "Teks soal (min 5, maks 10000 karakter)",
  },
  {
    col: "option_a",
    header: "option_a",
    example: "A lebih besar dari C",
    note: "Pilihan jawaban A",
  },
  {
    col: "option_b",
    header: "option_b",
    example: "B lebih besar dari A",
    note: "Pilihan jawaban B",
  },
  {
    col: "option_c",
    header: "option_c",
    example: "C lebih besar dari A",
    note: "Pilihan jawaban C",
  },
  {
    col: "option_d",
    header: "option_d",
    example: "Tidak bisa ditentukan",
    note: "Pilihan jawaban D",
  },
  {
    col: "option_e",
    header: "option_e",
    example: "A sama dengan C",
    note: "Pilihan jawaban E",
  },
  {
    col: "correct_answer",
    header: "correct_answer",
    example: "A",
    note: "Jawaban benar: A, B, C, D, atau E",
  },
  {
    col: "explanation",
    header: "explanation",
    example: "Karena A > B > C, maka A > C",
    note: "Pembahasan jawaban (maks 10000 karakter)",
  },
  {
    col: "status",
    header: "status",
    example: "draft",
    note: "draft atau active (default: draft)",
  },
];

async function downloadTemplate(req, res) {
  try {
    const wb = XLSX.utils.book_new();

    const categoryRows = await sequelize.query(
      `SELECT subtest,name FROM content_categories WHERE archived_at IS NULL ORDER BY subtest,name`,
      { type: require("sequelize").QueryTypes.SELECT },
    );
    const exampleCategory = categoryRows[0] || null;

    // Sheet 1: Template soal
    const headerRow = TEMPLATE_COLUMNS.map((c) => c.header);
    const exampleRow = [
      exampleCategory?.subtest || "PU",
      exampleCategory?.name || "",
      1,
      "Semua A adalah B. X adalah A. Kesimpulan yang tepat adalah ....",
      "X adalah B",
      "X bukan B",
      "Semua B adalah X",
      "Tidak dapat disimpulkan",
      "A dan B salah",
      "A",
      "Karena X termasuk A dan semua A termasuk B, maka X termasuk B.",
      "draft",
    ];
    const ws = XLSX.utils.aoa_to_sheet([headerRow, exampleRow]);

    // Lebar kolom otomatis
    ws["!cols"] = TEMPLATE_COLUMNS.map((c) => ({
      wch: Math.max(
        c.header.length,
        String(c.example).length,
        c.note.length,
        20,
      ),
    }));

    XLSX.utils.book_append_sheet(wb, ws, "Soal");

    // Sheet 2: Referensi
    const referenceRows = [
      ["Referensi Nilai Valid"],
      [],
      ["SUBTEST", "NAMA"],
      ...SUBTEST_ITEMS.map((item) => [item.code, item.name]),
      [],
      ["DIFFICULTY", "NAMA"],
      [1, "Fundamental"],
      [2, "Intermediate"],
      [3, "Advanced"],
      [4, "Mastery"],
      [],
      ["SUBTEST", "KATEGORI"],
      ...categoryRows.map((row) => [row.subtest, row.name]),
      [],
      ["Nilai lain", "correct_answer: A, B, C, D, E · status: draft, active"],
      [
        "Petunjuk",
        "Sheet Soal berisi tepat satu contoh. Ganti atau hapus contoh sebelum mengisi data. Kategori harus sama dengan nama pada daftar dan subtes terkait.",
      ],
    ];
    const refWs = XLSX.utils.aoa_to_sheet(referenceRows);
    refWs["!cols"] = [{ wch: 24 }, { wch: 48 }, { wch: 12 }, { wch: 32 }];
    XLSX.utils.book_append_sheet(wb, refWs, "Referensi");

    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="template_import_soal_matriq.xlsx"',
    );
    res.send(buf);
  } catch (error) {
    console.error("DOWNLOAD TEMPLATE ERROR:", error);
    return res.status(500).json(invalid("Gagal membuat template"));
  }
}

const REQUIRED_IMPORT_HEADERS = TEMPLATE_COLUMNS.map(
  (column) => column.header,
).filter((header) => header !== "status");

function readImportRows(file) {
  if (!file) return { error: "File Excel tidak ditemukan" };
  let workbook;
  try {
    workbook = XLSX.read(file.buffer, { type: "buffer" });
  } catch {
    return {
      error: "File tidak dapat dibaca. Pastikan format file adalah .xlsx",
    };
  }
  const sheetName = workbook.SheetNames[0];
  if (!sheetName)
    return { error: "File Excel kosong atau tidak memiliki sheet" };
  const sheet = workbook.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json(sheet, {
    header: 1,
    defval: "",
    blankrows: false,
  });
  if (!matrix.length)
    return { error: "File Excel kosong atau tidak memiliki header" };
  const headers = matrix[0].map((value) => String(value).trim().toLowerCase());
  const missing = REQUIRED_IMPORT_HEADERS.filter(
    (header) => !headers.includes(header),
  );
  if (missing.length)
    return { error: `Header Excel tidak lengkap: ${missing.join(", ")}` };
  const rows = XLSX.utils.sheet_to_json(sheet, { defval: "", raw: false });
  const normalizedRows = rows
    .map((row, index) => {
      const normalized = {};
      for (const key of Object.keys(row)) {
        normalized[key.toString().trim().toLowerCase()] = row[key];
      }
      return { row: index + 2, data: normalized };
    })
    .filter(({ data }) =>
      Object.values(data).some((value) => String(value).trim() !== ""),
    );
  const MAX_ROWS = 500;
  if (normalizedRows.length > MAX_ROWS) {
    return {
      error: `Maksimal ${MAX_ROWS} soal per sekali import. File Anda berisi ${normalizedRows.length} baris.`,
    };
  }
  if (!normalizedRows.length)
    return { error: "Tidak ada data soal di file Excel" };
  return { rows: normalizedRows };
}

async function prepareImport(req) {
  const parsed = readImportRows(req.file);
  if (parsed.error) return parsed;
  const isTutor = Number(req.user.role) === 3;
  const settings = require("../services/settings.service");
  const defaultStatus = isTutor
    ? (await settings.getSettingValue("tutor_submission_requires_review", true))
      ? "review"
      : "active"
    : await settings.getSettingValue("admin_question_default_status", "active");
  const valid = [];
  const errors = [];

  for (const item of parsed.rows) {
    const row = item.data;
    const rowNum = item.row;
    const rawStatus = String(row.status ?? "")
      .trim()
      .toLowerCase();
    const difficultyLevel = Number(
      row["difficulty_level"] ?? row["difficulty level"],
    );
    const payload = {
      subtest: String(row.subtest ?? "")
        .trim()
        .toUpperCase(),
      category: String(row["category"] ?? "").trim(),
      difficulty_level: difficultyLevel,
      difficulty:
        difficultyLevel === 1
          ? "easy"
          : difficultyLevel === 2
            ? "medium"
            : "hard",
      question: String(row["question"] ?? "").trim(),
      options: [
        {
          key: "A",
          text: String(row["option_a"] ?? row["option a"] ?? "").trim(),
        },
        {
          key: "B",
          text: String(row["option_b"] ?? row["option b"] ?? "").trim(),
        },
        {
          key: "C",
          text: String(row["option_c"] ?? row["option c"] ?? "").trim(),
        },
        {
          key: "D",
          text: String(row["option_d"] ?? row["option d"] ?? "").trim(),
        },
        {
          key: "E",
          text: String(row["option_e"] ?? row["option e"] ?? "").trim(),
        },
      ],
      correct_answer: String(
        row["correct_answer"] ?? row["correct answer"] ?? "",
      )
        .trim()
        .toUpperCase(),
      explanation: String(row["explanation"] ?? "").trim(),
      status: isTutor ? defaultStatus : rawStatus || defaultStatus,
    };
    const validation = validateQuestion(payload);
    if (validation.error) {
      errors.push({
        row: rowNum,
        error: validation.error,
        data: { ...payload, question: payload.question.slice(0, 120) },
      });
      continue;
    }
    if (!isTutor && !["draft", "active"].includes(validation.value.status)) {
      errors.push({
        row: rowNum,
        error: "Status Admin harus draft atau active",
        data: { ...payload, question: payload.question.slice(0, 120) },
      });
      continue;
    }
    const categoryIssue = await categoryError(validation.value);
    if (categoryIssue) {
      errors.push({
        row: rowNum,
        error: categoryIssue,
        data: { ...payload, question: payload.question.slice(0, 120) },
      });
      continue;
    }
    valid.push({ row: rowNum, value: validation.value });
  }
  return {
    valid,
    errors,
    total: valid.length + errors.length,
    status: defaultStatus,
  };
}

async function validateImport(req, res) {
  try {
    const prepared = await prepareImport(req);
    if (prepared.error) return res.status(400).json(invalid(prepared.error));
    const rows = [
      ...prepared.valid.map((item) => ({
        row: item.row,
        status: "valid",
        data: item.value,
      })),
      ...prepared.errors.map((item) => ({ ...item, status: "error" })),
    ].sort((a, b) => a.row - b.row);
    return res.json({
      success: true,
      data: {
        total: prepared.total,
        valid: prepared.valid.length,
        invalid: prepared.errors.length,
        rows,
      },
    });
  } catch (error) {
    console.error("VALIDATE QUESTION IMPORT ERROR:", error);
    return res.status(500).json(invalid("Gagal memvalidasi file soal"));
  }
}

async function importQuestions(req, res) {
  try {
    const prepared = await prepareImport(req);
    if (prepared.error) return res.status(400).json(invalid(prepared.error));
    if (prepared.errors.length) {
      return res
        .status(422)
        .json({
          success: false,
          message: `${prepared.errors.length} baris masih tidak valid. Tidak ada soal yang diimpor.`,
          data: { success: [], errors: prepared.errors },
        });
    }
    const now = new Date();
    const values = prepared.valid.map((item) => ({
      ...item.value,
      created_by_id: req.user.user_id,
      submitted_at:
        Number(req.user.role) === 3 && item.value.status !== "draft"
          ? now
          : null,
      reviewed_by_id: null,
      reviewed_at: null,
      rejection_reason: null,
    }));
    await sequelize.transaction(async (transaction) => {
      await Question.bulkCreate(values, { transaction, validate: true });
    });
    if (Number(req.user.role) === 3 && prepared.status === "review") {
      await notifications.adminsAfterEvent({
        type: "new_question_review",
        title: "Import Soal Menunggu Review",
        message: `${values.length} soal baru dari Tutor menunggu review.`,
        actionUrl: "/moderation",
      });
    }
    const success = prepared.valid.map((item) => ({
      row: item.row,
      question: item.value.question.slice(0, 80),
    }));
    return res
      .status(201)
      .json({
        success: true,
        message: "Import berhasil",
        data: { processed: values.length, success, errors: [] },
      });
  } catch (error) {
    console.error("IMPORT QUESTIONS ERROR:", error);
    return res
      .status(500)
      .json(invalid("Import gagal. Tidak ada soal yang disimpan."));
  }
}

module.exports = {
  getQuestions,
  getSummary,
  getQuestionById,
  createQuestion,
  updateQuestion,
  deleteQuestion,
  bulkDeleteQuestions,
  validateQuestion,
  categoryError,
  downloadTemplate,
  validateImport,
  importQuestions,
};
