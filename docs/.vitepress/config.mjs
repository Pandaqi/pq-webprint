import { defineConfig } from "vitepress";

export default defineConfig({
    title: "PQ Webprint",
    description: "Paginate HTML for print, write PDFs, mount a reader and export EPUB.",
    themeConfig: {
        nav: [
            { text: "Guide", link: "/guide/pagination" },
            { text: "Reader", link: "/guide/reader" },
            { text: "EPUB", link: "/guide/epub" },
            { text: "PDF", link: "/guide/pdf" },
            { text: "Covers", link: "/guide/covers" },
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
                    { text: "Covers", link: "/guide/covers" }, { text: "SVG and documents", link: "/guide/svg" },
                ],
            },
            {
                text: "Reference",
                items: [
                    { text: "Architecture", link: "/architecture" },
                    { text: "Benchmarks", link: "/benchmarks" },
                ],
            },
        ],
    },
});
