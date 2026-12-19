import { defineConfig } from "vitepress";

export default defineConfig({
    title: "PQ Webprint",
    description: "Paginate HTML for print and write print-ready PDFs, in small tree-shakeable modules.",
    base: "/pq-webprint/",
    cleanUrls: true,
    themeConfig: {
        nav: [
            { text: "Guide", link: "/guide/pagination" },
            { text: "Architecture", link: "/architecture" },
            { text: "Benchmarks", link: "/benchmarks" },
        ],
        sidebar: [
            {
                text: "Guide",
                items: [
                    { text: "Pagination", link: "/guide/pagination" },
                    { text: "PDF writing", link: "/guide/pdf" },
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
