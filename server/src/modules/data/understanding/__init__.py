"""What Aicser understood about a connection, worked out once when data arrives or changes.

One pass for every way data comes in (a database connected or refreshed, a file uploaded, a table saved
from Prepare, a notebook or a model): tables and columns seen, column roles, personal data, joins with
how well they match, what a derived table inherits from where it came from, a starter metrics model,
suggested descriptions and quality checks, and what changed since the last pass. It runs in the
background (job ``understand_data``); people review the result in one place and accept or change it.
"""
