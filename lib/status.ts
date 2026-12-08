export const STATUS: Record<string, string> = {
  created: "Projeto criado", script_generated: "Roteiro gerado", script_awaiting_approval: "Roteiro aguardando aprovação",
  storyboard_created: "Storyboard criado", visuals_generating: "Materiais visuais em geração",
  visuals_awaiting_approval: "Materiais aguardando aprovação", audio_generated: "Narração gerada",
  audio_awaiting_approval: "Narração aguardando aprovação", editing: "Edição em andamento",
  edit_awaiting_approval: "Edição aguardando aprovação", rendering: "Renderização",
  completed: "Vídeo finalizado", failed: "Falha", archived: "Arquivado",
};
export const AWAITING = ["script_awaiting_approval","visuals_awaiting_approval","audio_awaiting_approval","edit_awaiting_approval"];
export const DONE = ["completed"]; export const FAILED = ["failed"];
