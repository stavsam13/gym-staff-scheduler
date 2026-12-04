# Solver Lambda: OR-Tools is too big for a zip package (PRD §8.1).
# Build context is the repo root: docker build -f docker/solver.Dockerfile .
FROM public.ecr.aws/lambda/python:3.12

COPY docker/solver-requirements.txt /tmp/requirements.txt
RUN pip install --no-cache-dir -r /tmp/requirements.txt

COPY solver/scheduler_solver ${LAMBDA_TASK_ROOT}/scheduler_solver
COPY backend/src/scheduler_backend ${LAMBDA_TASK_ROOT}/scheduler_backend

CMD ["scheduler_backend.worker.handler"]
