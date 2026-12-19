import os
from typing import Literal
import httpx
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

app = FastAPI()

class Request(BaseModel):
    topic: str = Field(min_length=1, max_length=400)
    tone: Literal["cercano", "neutral"]

@app.post("/draft")
async def draft(item: Request):
    model = os.getenv("OLLAMA_MODEL")
    if not model:
        prefix = "Te contamos cómo funciona" if item.tone == "cercano" else "Guía de uso"
        return {"draft": f"{prefix}: {item.topic}.", "source": "demo"}
    async with httpx.AsyncClient(timeout=26) as client:
        try:
            res = await client.post(os.environ.get("OLLAMA_URL","http://127.0.0.1:11434/api/generate"),
                json={"model": model, "stream": False,
                      "system": "Redactá un borrador breve en español para revisión humana. No inventes datos.",
                      "prompt": f"Tono {item.tone}. Tema: {item.topic}"})
            res.raise_for_status()
            return {"draft": res.json()["response"], "source":"ollama"}
        except (httpx.HTTPError, KeyError, ValueError) as err:
            raise HTTPException(502,"El modelo no respondió correctamente") from err
