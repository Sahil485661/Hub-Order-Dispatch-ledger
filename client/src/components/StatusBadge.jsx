export function StatusBadge({ status }) {
  const styles = {
    DRAFT: 'bg-[#FEF3C7] text-[#78350F] border-[#D97706]',
    READY: 'bg-[#E6F4EA] text-[#134E3A] border-[#1D4D3E]',
    PASTED: 'bg-[#EDEAE0] text-[#3F3C35] border-[#B8B1A2]',
  };

  const labels = {
    DRAFT: 'Draft',
    READY: 'Ready to Copy',
    PASTED: 'Pasted',
  };

  return (
    <span
      className={`inline-flex items-center rounded-sm border px-2 py-0.5 text-xs font-semibold ${
        styles[status] || 'bg-[#EFECE4] text-[#3F3C35] border-[#B8B1A2]'
      }`}
    >
      {labels[status] || status}
    </span>
  );
}
