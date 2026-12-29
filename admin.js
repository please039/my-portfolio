const loginPanel = document.querySelector("#login-panel");
const loginForm = document.querySelector("#login-form");
const loginNotice = document.querySelector("#login-notice");
const setupHelp = document.querySelector("#setup-help");
const projectsPanel = document.querySelector("#projects-panel");
const projectList = document.querySelector("#project-list");
const notice = document.querySelector("#notice");

async function api(url, options = {}) {
  const headers = { ...options.headers };
  let body = options.body;

  if (body && typeof body !== "string" && !(body instanceof Blob)) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(body);
  }

  const response = await fetch(url, { ...options, headers, body });
  const contentType = response.headers.get("content-type") || "";
  const result = contentType.includes("application/json") ? await response.json() : null;
  if (!response.ok) {
    throw new Error(result?.error || `เกิดข้อผิดพลาด (${response.status})`);
  }
  return result;
}

function showNotice(message, success = false) {
  const target = projectsPanel.hidden ? loginNotice : notice;
  target.textContent = message;
  target.classList.toggle("success", success);
}

function showLogin(enabled) {
  loginPanel.hidden = false;
  projectsPanel.hidden = true;
  setupHelp.hidden = enabled;
  loginForm.querySelector("button").disabled = !enabled;
  loginForm.querySelector("input").disabled = !enabled;
}

function showProjects() {
  loginPanel.hidden = true;
  projectsPanel.hidden = false;
  showNotice("");
}

function createField(labelText, name, value, options = {}) {
  const wrapper = document.createElement("label");
  wrapper.className = "field";
  wrapper.textContent = labelText;

  const input = document.createElement("input");
  input.name = name;
  input.value = value || "";
  input.type = options.type || "text";
  if (options.maxLength) input.maxLength = options.maxLength;
  if (options.placeholder) input.placeholder = options.placeholder;
  if (options.required) input.required = true;
  wrapper.append(input);
  return { wrapper, input };
}

function createTypeField(project) {
  const wrapper = document.createElement("label");
  wrapper.className = "field";
  wrapper.textContent = "ประเภทผลงาน";

  const select = document.createElement("select");
  select.name = "type";
  for (const [value, label] of [
    ["project", "ผลงาน"],
    ["certificate", "Certificates"],
  ]) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    select.append(option);
  }
  select.value = project.type === "certificate" ? "certificate" : "project";
  wrapper.append(select);
  return { wrapper, select };
}

async function uploadToVercelBlob(file, kind) {
  if (typeof window.portfolioBlobUpload !== "function") {
    throw new Error("ตัวอัปโหลด Vercel ยังไม่พร้อม กรุณา build โปรเจกต์ใหม่");
  }

  const imageExtensions = new Map([
    ["image/avif", "avif"],
    ["image/gif", "gif"],
    ["image/jpeg", "jpg"],
    ["image/png", "png"],
    ["image/webp", "webp"],
  ]);
  const id = crypto.randomUUID().replaceAll("-", "");
  const extension = kind === "image" ? imageExtensions.get(file.type) : "";
  if (kind === "image" && !extension) {
    throw new Error("รองรับไฟล์ JPG, PNG, WebP, GIF และ AVIF เท่านั้น");
  }
  const pathname = kind === "image" ? `images/${id}.${extension}` : `uploads/${id}`;
  return window.portfolioBlobUpload(pathname, file, {
    access: "private",
    handleUploadUrl: "/api/admin/blob-upload",
    clientPayload: JSON.stringify({ kind, name: file.name }),
    multipart: true,
  });
}

function renderProject(project, index) {
  const form = document.createElement("form");
  form.className = "project-editor";

  const preview = document.createElement("img");
  preview.className = "image-preview";
  preview.alt = "";
  preview.hidden = !project.image;
  if (project.image) preview.src = project.image;

  const fields = document.createElement("div");
  fields.className = "editor-fields";
  const titleField = createField("ชื่อผลงาน", "name", project.name, {
    maxLength: 120,
    required: true,
  });
  const typeField = createTypeField(project);
  const imageField = createField("ลิงก์รูปภาพ", "image", project.image, {
    placeholder: "https://... หรือเลือกรูปจากเครื่อง",
  });
  const linkField = createField("ลิงก์ผลงาน (ถ้ามี)", "url", project.url, {
    type: "url",
    placeholder: "https://...",
  });

  const imageLabel = document.createElement("label");
  imageLabel.className = "field";
  imageLabel.textContent = "อัปโหลดรูปหน้าปก";
  const imageInput = document.createElement("input");
  imageInput.className = "file-input";
  imageInput.name = "imageFile";
  imageInput.type = "file";
  imageInput.accept = "image/jpeg,image/png,image/webp,image/gif,image/avif";
  imageLabel.append(imageInput);

  const attachmentField = document.createElement("label");
  attachmentField.className = "field";
  attachmentField.textContent = "ไฟล์แนบ";
  const attachmentInput = document.createElement("input");
  attachmentInput.className = "file-input";
  attachmentInput.name = "attachmentFile";
  attachmentInput.type = "file";
  const attachmentStatus = document.createElement("span");
  attachmentStatus.className = "file-status";
  const clearAttachmentButton = document.createElement("button");
  clearAttachmentButton.className = "button button-quiet button-clear-file";
  clearAttachmentButton.type = "button";
  clearAttachmentButton.textContent = "เอาไฟล์แนบออก";
  clearAttachmentButton.hidden = !project.file;
  attachmentField.append(attachmentInput, attachmentStatus, clearAttachmentButton);
  let clearAttachment = false;

  function updateAttachmentStatus() {
    const selectedFile = attachmentInput.files[0];
    if (selectedFile) {
      clearAttachment = false;
      attachmentStatus.textContent = `เลือกไฟล์: ${selectedFile.name}`;
    } else if (clearAttachment) {
      attachmentStatus.textContent = "ไฟล์แนบจะถูกเอาออกเมื่อบันทึก";
    } else {
      attachmentStatus.textContent = project.file
        ? `ไฟล์ปัจจุบัน: ${project.file.name}`
        : "ยังไม่มีไฟล์แนบ";
    }
    clearAttachmentButton.hidden = !project.file || clearAttachment || Boolean(selectedFile);
  }

  attachmentInput.addEventListener("change", updateAttachmentStatus);
  clearAttachmentButton.addEventListener("click", () => {
    clearAttachment = true;
    attachmentInput.value = "";
    updateAttachmentStatus();
  });
  updateAttachmentStatus();

  const actions = document.createElement("div");
  actions.className = "editor-actions";
  const hint = document.createElement("p");
  hint.textContent = "รูปสูงสุด 8 MB · ไฟล์แนบสูงสุด 25 MB · ไฟล์แนบจะดาวน์โหลด ไม่เปิดทำงานบนเว็บ";
  const buttons = document.createElement("div");
  buttons.className = "action-buttons";
  const saveButton = document.createElement("button");
  saveButton.className = "button button-primary";
  saveButton.type = "submit";
  saveButton.textContent = "บันทึก";
  const deleteButton = document.createElement("button");
  deleteButton.className = "button button-delete";
  deleteButton.type = "button";
  deleteButton.textContent = "ลบ";
  buttons.append(saveButton, deleteButton);
  actions.append(hint, buttons);

  function updatePreview() {
    const image = imageField.input.value.trim();
    preview.hidden = !image;
    if (image) preview.src = image;
    else preview.removeAttribute("src");
  }

  imageField.input.addEventListener("input", updatePreview);
  preview.addEventListener("error", () => {
    preview.hidden = true;
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    saveButton.disabled = true;
    try {
      let attachment = clearAttachment ? null : project.file || null;
      const selectedAttachment = attachmentInput.files[0];
      if (selectedAttachment) {
        if (window.PORTFOLIO_USE_BLOB) {
          const uploadedFile = await uploadToVercelBlob(selectedAttachment, "file");
          const id = uploadedFile.pathname.match(/^uploads\/([a-f0-9]{32})$/)?.[1];
          if (!id) throw new Error("อัปโหลดไฟล์ไม่สำเร็จ");
          attachment = { url: `/files/${id}`, name: selectedAttachment.name };
        } else {
          const uploadedFile = await api("/api/admin/files", {
            method: "POST",
            headers: {
              "Content-Type": selectedAttachment.type || "application/octet-stream",
              "X-File-Name": encodeURIComponent(selectedAttachment.name),
            },
            body: selectedAttachment,
          });
          attachment = uploadedFile.file;
        }
      }

      const imageFile = imageInput.files[0];
      let image = imageField.input.value.trim();
      if (imageFile) {
        if (window.PORTFOLIO_USE_BLOB) {
          const uploaded = await uploadToVercelBlob(imageFile, "image");
          const match = uploaded.pathname.match(/^images\/([a-f0-9]{32})\.(avif|gif|jpe?g|png|webp)$/);
          if (!match) throw new Error("อัปโหลดรูปไม่สำเร็จ");
          image = `/api/media?kind=image&id=${match[1]}&ext=${match[2]}`;
        } else {
          const uploaded = await api("/api/admin/images", {
            method: "POST",
            headers: { "Content-Type": imageFile.type },
            body: imageFile,
          });
          image = uploaded.image;
        }
      }

      await api(`/api/admin/projects/${index}`, {
        method: "PUT",
        body: {
          name: titleField.input.value,
          type: typeField.select.value,
          image,
          url: linkField.input.value,
          file: attachment,
        },
      });
      await loadProjects();
      showNotice("บันทึกผลงานแล้ว", true);
    } catch (error) {
      showNotice(error.message);
    } finally {
      saveButton.disabled = false;
    }
  });

  deleteButton.addEventListener("click", async () => {
    if (!window.confirm(`ลบ “${project.name}” ใช่ไหม?`)) return;
    deleteButton.disabled = true;
    try {
      await api(`/api/admin/projects/${index}`, { method: "DELETE" });
      await loadProjects();
      showNotice("ลบผลงานแล้ว", true);
    } catch (error) {
      showNotice(error.message);
      deleteButton.disabled = false;
    }
  });

  fields.append(
    titleField.wrapper,
    typeField.wrapper,
    imageField.wrapper,
    imageLabel,
    attachmentField,
    linkField.wrapper,
    actions,
  );
  form.append(preview, fields);
  return form;
}

async function loadProjects() {
  const projects = await api("/api/projects");
  projectList.replaceChildren();
  projects.forEach((project, index) => {
    projectList.append(renderProject(project, index));
  });
}

async function checkSession() {
  let session;
  try {
    session = await api("/api/admin/session");
  } catch (error) {
    showLogin(false);
    showNotice(error.message);
    return;
  }

  if (!session.enabled) {
    showLogin(false);
  } else if (session.authenticated) {
    showProjects();
    try {
      await loadProjects();
    } catch (error) {
      showNotice(error.message);
    }
  } else {
    showLogin(true);
  }
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = loginForm.querySelector("button");
  button.disabled = true;
  try {
    await api("/api/admin/login", {
      method: "POST",
      body: { password: loginForm.elements.password.value },
    });
    loginForm.reset();
    showProjects();
    await loadProjects();
  } catch (error) {
    setupHelp.hidden = true;
    showNotice(error.message);
  } finally {
    button.disabled = false;
  }
});

document.querySelector("#add-project").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await api("/api/admin/projects", {
      method: "POST",
      body: { name: "ผลงานใหม่" },
    });
    await loadProjects();
    showNotice("เพิ่มผลงานแล้ว แก้ชื่อหรือใส่รูปได้เลย", true);
  } catch (error) {
    showNotice(error.message);
  } finally {
    button.disabled = false;
  }
});

document.querySelector("#logout-button").addEventListener("click", async () => {
  try {
    await api("/api/admin/logout", { method: "POST" });
    showLogin(true);
  } catch (error) {
    showNotice(error.message);
  }
});

checkSession();
