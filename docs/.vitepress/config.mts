import { defineConfig } from "vitepress";

export default defineConfig({
    title: "PQ Webprint",
    description: "Paginate HTML, write PDFs, read books and export EPUB from one small config.",
    base: "/pq-webprint/",
    cleanUrls: true,
    themeConfig: {
        nav: [
            { text: "Guide", link: "/guide/pagination" },
            { text: "Book config", link: "/guide/config" },
            { text: "Reference", link: "/guide/api" },
            { text: "Architecture", link: "/architecture" },
            { text: "Benchmarks", link: "/benchmarks" },
        ],
        sidebar: [
            {
                text: "Start",
                items: [
                    { text: "Overview", link: "/" },
                    { text: "Pagination", link: "/guide/pagination" },
                    { text: "PDF writing", link: "/guide/pdf" },
                    { text: "Reader", link: "/guide/reader" },
                    { text: "EPUB", link: "/guide/epub" },
                    { text: "SVG and documents", link: "/guide/svg" },
                ],
            },
            {
                text: "Books",
                items: [
                    { text: "Book config", link: "/guide/config" },
                    { text: "Chapter decorations", link: "/guide/decorations" },
                    { text: "Covers and wraparounds", link: "/guide/covers" },
                    { text: "Editor", link: "/guide/editor" },
                    { text: "CLI", link: "/guide/cli" },
                ],
            },
            {
                text: "Reference",
                items: [
                    { text: "API reference", link: "/guide/api" },
                    { text: "Architecture", link: "/architecture" },
                    { text: "Benchmarks", link: "/benchmarks" },
                ],
            },
        ],
        socialLinks: [{ icon: "github", link: "https://github.com/Pandaqi/pq-webprint" }],
        search: { provider: "local" },
        outline: { level: [2, 3] },
        footer: {
            message: "Released under the MIT license.",
            copyright: "Made by Pandaqi.",
        },
    },
});
