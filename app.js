const projectGrid = document.querySelector("#project-grid");
const certificateGrid = document.querySelector("#certificate-grid");

function createProjectCard(project) {
  const article = document.createElement("article");
  article.className = "project-card";

  const artwork = document.createElement("div");
  artwork.className = "project-art";
  artwork.setAttribute("aria-hidden", "true");
  artwork.style.setProperty("--art-bg", project.color || "#212620");
  artwork.style.setProperty("--art-accent", project.accent || "#c1ef78");

  if (project.image) {
    const image = document.createElement("img");
    image.className = "project-image";
    image.src = project.image;
    image.alt = "";
    image.loading = "lazy";
    artwork.append(image);
  } else {
    const composition = document.createElement("div");
    composition.className = `art-composition visual-${project.visual || "abstract"}`;
    composition.append(
      document.createElement("span"),
      document.createElement("span"),
      document.createElement("span"),
    );
    artwork.append(composition);
  }

  const title = document.createElement("h3");
  title.className = "project-title";
  title.textContent = project.name;
  const projectTarget = project.url || project.file?.url;
  if (projectTarget) {
    const link = document.createElement("a");
    link.className = "project-title-link";
    link.href = projectTarget;
    link.textContent = project.name;
    if (project.url) {
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.setAttribute("aria-label", `${project.name} (เปิดแท็บใหม่)`);
    } else if (project.file) {
      link.download = project.file.name;
    }
    title.replaceChildren(link);
  }
  if (project.url && project.file) {
    const downloadLink = document.createElement("a");
    downloadLink.className = "project-download";
    downloadLink.href = project.file.url;
    downloadLink.download = project.file.name;
    downloadLink.setAttribute("aria-label", `ดาวน์โหลดไฟล์ ${project.file.name}`);
    downloadLink.textContent = "↓";
    title.append(downloadLink);
  }

  article.append(artwork, title);
  return article;
}

async function loadProjects() {
  try {
    const response = await fetch("/api/projects");
    if (!response.ok) {
      throw new Error(`โหลดโปรเจกต์ไม่สำเร็จ (${response.status})`);
    }

    const projects = await response.json();
    if (!Array.isArray(projects)) {
      throw new Error("รูปแบบข้อมูลโปรเจกต์ไม่ถูกต้อง");
    }

    const projectItems = projects.filter((project) => project.type !== "certificate");
    const certificateItems = projects.filter((project) => project.type === "certificate");

    function renderGrid(grid, items, emptyText) {
      grid.replaceChildren();
      if (items.length === 0) {
        const emptyState = document.createElement("p");
        emptyState.className = "empty-state";
        emptyState.textContent = emptyText;
        grid.append(emptyState);
        return;
      }

      for (const project of items) {
        grid.append(createProjectCard(project));
      }
    }

    renderGrid(projectGrid, projectItems, "ยังไม่มีผลงาน");
    renderGrid(certificateGrid, certificateItems, "ยังไม่มี Certificates");
  } catch (error) {
    console.error("Unable to load portfolio projects:", error);
    for (const grid of [projectGrid, certificateGrid]) {
      const errorState = document.createElement("p");
      errorState.className = "error-state";
      errorState.textContent = "โหลดข้อมูลไม่สำเร็จ";
      grid.replaceChildren(errorState);
    }
  }
}

document.querySelector("#year").textContent = new Date().getFullYear();
loadProjects();
