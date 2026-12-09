import { useMemo, useState } from "react";
import { BookOpen, ChevronDown, Search } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { helpSections } from "@/content/helpContent";

export default function HelpCenter() {
  const [search, setSearch] = useState("");
  const normalizedSearch = search.trim().toLocaleLowerCase();

  const visibleSections = useMemo(() => {
    if (!normalizedSearch) return helpSections;

    return helpSections
      .map((section) => ({
        ...section,
        topics: section.topics.filter((topic) =>
          [section.title, section.summary, topic.title, ...topic.keywords, ...topic.content]
            .join(" ")
            .toLocaleLowerCase()
            .includes(normalizedSearch),
        ),
      }))
      .filter((section) => section.topics.length > 0);
  }, [normalizedSearch]);

  const topicCount = visibleSections.reduce((count, section) => count + section.topics.length, 0);

  return (
    <section aria-labelledby="tutorial-help-title" className="space-y-5">
      <div>
        <div className="flex items-center gap-2">
          <BookOpen className="h-5 w-5 text-primary" aria-hidden="true" />
          <h2 id="tutorial-help-title" className="text-xl font-semibold">Tutorial and Help</h2>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          Search the user manual and FAQs for website and field mobile app workflows.
        </p>
      </div>

      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search topics, pages, or workflow steps..."
          aria-label="Search Tutorial and Help"
          className="pl-9"
          data-testid="input-help-search"
        />
      </div>

      <p className="text-sm text-muted-foreground" aria-live="polite">
        {normalizedSearch
          ? `${topicCount} ${topicCount === 1 ? "topic" : "topics"} found`
          : "Browse the sections below or search the manual."}
      </p>

      {visibleSections.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            No help topics match “{search}”. Try a page name or a different keyword.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {visibleSections.map((section) => (
            <details key={section.title} className="group rounded-lg border bg-card" open={Boolean(normalizedSearch)}>
              <summary className="flex cursor-pointer list-none items-start justify-between gap-4 p-4 [&::-webkit-details-marker]:hidden">
                <div>
                  <h3 className="font-semibold">{section.title}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{section.summary}</p>
                  <span className="mt-2 inline-block text-xs text-muted-foreground">
                    {section.topics.length} {section.topics.length === 1 ? "topic" : "topics"}
                  </span>
                </div>
                <ChevronDown className="mt-1 h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden="true" />
              </summary>
              <div className="space-y-3 border-t px-4 pb-4 pt-3">
                {section.topics.map((topic) => (
                  <Card key={topic.title} className="border-muted shadow-none">
                    <CardHeader className="pb-2">
                      <CardTitle className="text-base">{topic.title}</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-2">
                      {topic.content.map((paragraph, index) => (
                        <CardDescription key={index} className="text-sm leading-6 text-foreground/80">
                          {paragraph}
                        </CardDescription>
                      ))}
                    </CardContent>
                  </Card>
                ))}
              </div>
            </details>
          ))}
        </div>
      )}
    </section>
  );
}
