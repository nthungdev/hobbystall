declare const worker: {
  fetch(
    request: Request,
    env: { STAGING_ORIGIN?: string; EDGE_SECRET?: string },
  ): Promise<Response>;
};
export default worker;
