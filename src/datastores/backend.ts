export interface DatastoreBackend {
  /** Check the connection without touching application records. Reject with ConnectionError if unavailable. */
  ping(): Promise<void>

  /** Release this connection. Calling close again is harmless. */
  close(): Promise<void>
}
