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
            { text: "Covers", link: "/guide/covers" },
            { text: "Editor", link: "/guide/editor" },
            { text: "Reader", link: "/guide/reader" },
            { text: "EPUB", link: "/guide/epub" },
            { text: "PDF", link: "/guide/pdf" },
            { text: "Architecture", link: "/architecture" },
            { text: "Benchmarks", link: "/benchmarks" },
        ],
        sidebar: [
            {
                text: "Guide",
                items: [
                    { text: "Pagination", link: "/guide/pagination" },
                    { text: "PDF writing", link: "/guide/pdf" },
                    { text: "Reader", link: "/guide/reader" },
                    { text: "EPUB", link: "/guide/epub" },
                    { text: "Book config", link: "/guide/config" },
                    { text: "Covers", link: "/guide/covers" },
                    { text: "Editor", link: "/guide/editor" },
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
