import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { usePsicoPatients, type PsicoBooking, type PsicoPatient } from "@/hooks/use-psico-gleego";

export type PatientChoice = Pick<PsicoBooking, "paciente_id" | "nome" | "novo_paciente">;

interface Props {
  /** Pacientes cadastrados com o telefone da conversa. */
  patients: PsicoPatient[];
  contactName: string;
  canRegister: boolean;
  /** null enquanto não houver um paciente definido. */
  onChange: (choice: PatientChoice | null) => void;
}

const SEARCH = "buscar";
const NEW = "novo";

/** Escolhe um paciente já cadastrado na clínica; cadastrar um novo só se o acesso permitir. */
export function PatientPicker({ patients, contactName, canRegister, onChange }: Props) {
  const [option, setOption] = useState(patients.length === 0 ? SEARCH : patients.length === 1 ? patients[0].id : "");
  const [search, setSearch] = useState(patients.length ? "" : contactName.split(" ")[0]);
  const [term, setTerm] = useState(search);
  const [found, setFound] = useState<PsicoPatient | null>(null);
  const [name, setName] = useState(patients.length ? "" : contactName);
  const results = usePsicoPatients(term, option === SEARCH && !found);

  useEffect(() => {
    const timer = setTimeout(() => setTerm(search), 350);
    return () => clearTimeout(timer);
  }, [search]);

  const patientId = option === SEARCH ? found?.id : option === NEW ? undefined : option;
  const newName = option === NEW ? name.trim() : "";
  useEffect(() => {
    onChange(patientId ? { paciente_id: patientId } : newName ? { nome: newName, novo_paciente: true } : null);
  }, [patientId, newName, onChange]);

  return (
    <div className="space-y-2">
      <Label htmlFor="chat-patient">Paciente</Label>
      {patients.length === 0 && (
        <p className="text-sm text-muted-foreground">Nenhum paciente cadastrado com este telefone.</p>
      )}
      {(patients.length > 0 || canRegister) && (
        <Select value={option} onValueChange={(v) => { setOption(v); setFound(null); }}>
          <SelectTrigger id="chat-patient"><SelectValue placeholder="Escolha" /></SelectTrigger>
          <SelectContent>
            {patients.map((p) => <SelectItem key={p.id} value={p.id}>{p.nome}</SelectItem>)}
            <SelectItem value={SEARCH}>Buscar outro paciente cadastrado</SelectItem>
            {canRegister && <SelectItem value={NEW}>Cadastrar paciente novo</SelectItem>}
          </SelectContent>
        </Select>
      )}

      {option === SEARCH && (found ? (
        <div className="flex items-center justify-between gap-2 rounded-md border px-3 py-1.5 text-sm">
          <span className="min-w-0 truncate font-medium">{found.nome}</span>
          <Button type="button" size="sm" variant="ghost" onClick={() => setFound(null)}>Trocar</Button>
        </div>
      ) : (
        <>
          <Input aria-label="Buscar paciente pelo nome" value={search} maxLength={100} placeholder="Nome do paciente (3 letras ou mais)" onChange={(e) => setSearch(e.target.value)} />
          {results.isFetching && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Buscando" />}
          {results.error && <p className="text-sm text-destructive">{(results.error as Error).message}</p>}
          {results.data && !results.isFetching && (results.data.pacientes.length > 0 ? (
            <ul className="max-h-40 divide-y overflow-y-auto rounded-md border">
              {results.data.pacientes.map((p) => (
                <li key={p.id}>
                  <button type="button" className="flex w-full justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-muted" onClick={() => setFound(p)}>
                    <span className="truncate">{p.nome}</span>
                    <span className="shrink-0 text-muted-foreground">{p.final_telefone ? `final ${p.final_telefone}` : "sem telefone"}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Ninguém com esse nome nas suas agendas. {canRegister ? "Se for paciente novo, escolha Cadastrar paciente novo." : "Se for paciente novo, cadastre primeiro no Psico Gleego."}</p>
          ))}
        </>
      ))}
      {option === SEARCH && found && <p className="text-xs text-muted-foreground">O telefone é diferente do cadastro. A sessão vai para conferência no Psico Gleego.</p>}

      {option === NEW && (
        <>
          <Input aria-label="Nome completo do paciente novo" value={name} maxLength={255} placeholder="Nome completo" onChange={(e) => setName(e.target.value)} />
          <p className="text-xs text-muted-foreground">O cadastro novo vai para conferência no Psico Gleego.</p>
        </>
      )}
    </div>
  );
}
