import React from 'react';

interface AnswerContentProps {
  text: string;
}

function renderInlineFormatting(line: string): React.ReactNode[] {
  const parts = line.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-slate-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

type Block =
  | { type: 'paragraph'; lines: string[] }
  | { type: 'bullets'; items: string[] }
  | { type: 'numbered'; items: string[] };

function parseBlocks(text: string): Block[] {
  const rawLines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      // Blank line separates paragraphs cleanly
      const last = blocks[blocks.length - 1];
      if (last && last.type === 'paragraph') {
        blocks.push({ type: 'paragraph', lines: [] });
      }
      continue;
    }

    const bulletMatch = trimmed.match(/^[-*•]\s+(.*)$/);
    if (bulletMatch) {
      const last = blocks[blocks.length - 1];
      if (last && last.type === 'bullets') {
        last.items.push(bulletMatch[1]);
      } else {
        blocks.push({ type: 'bullets', items: [bulletMatch[1]] });
      }
      continue;
    }

    const numMatch = trimmed.match(/^\d+[.)]\s+(.*)$/);
    if (numMatch) {
      const last = blocks[blocks.length - 1];
      if (last && last.type === 'numbered') {
        last.items.push(numMatch[1]);
      } else {
        blocks.push({ type: 'numbered', items: [numMatch[1]] });
      }
      continue;
    }

    const last = blocks[blocks.length - 1];
    if (last && last.type === 'paragraph') {
      last.lines.push(trimmed);
    } else {
      blocks.push({ type: 'paragraph', lines: [trimmed] });
    }
  }

  return blocks.filter((b) =>
    b.type === 'paragraph' ? b.lines.length > 0 : b.items.length > 0
  );
}

export function AnswerContent({ text }: AnswerContentProps) {
  const blocks = parseBlocks(text);

  return (
    <div className="space-y-4 text-[15.5px] leading-[1.72] text-slate-800 max-w-[68ch]">
      {blocks.map((block, index) => {
        if (block.type === 'bullets') {
          return (
            <ul key={index} className="space-y-2.5 pl-5 list-disc marker:text-[#0F766E]">
              {block.items.map((item, itemIdx) => (
                <li key={itemIdx} className="pl-1">
                  {renderInlineFormatting(item)}
                </li>
              ))}
            </ul>
          );
        }

        if (block.type === 'numbered') {
          return (
            <ol
              key={index}
              className="space-y-2.5 pl-5 list-decimal marker:text-slate-500 marker:font-medium"
            >
              {block.items.map((item, itemIdx) => (
                <li key={itemIdx} className="pl-1">
                  {renderInlineFormatting(item)}
                </li>
              ))}
            </ol>
          );
        }

        return (
          <p key={index} className="whitespace-pre-line">
            {renderInlineFormatting(block.lines.join('\n'))}
          </p>
        );
      })}
    </div>
  );
}
