import fetch from "cross-fetch";

export default async function graphqlFetcher<T>(
  endpoint: string,
  query: string,
  variables?: object
): Promise<T | undefined> {
  try {
    const response = await fetch(endpoint, {
      body: JSON.stringify({ query, variables }),
      headers: { "Content-type": "application/json" },
      method: "POST",
    });

    if (!response.ok) {
      throw new Error(`HTTP error: ${response.status}`);
    }

    const { data, errors } = await response.json();

    // Hasura answers an invalid query with HTTP 200, errors and no data
    if (!data && errors?.length) {
      throw new Error(`GraphQL errors: ${errors.map((e: { message?: string }) => e.message).join("; ")}`);
    }

    return data;
  } catch (error) {
    throw new Error(`Error fetching GraphQL query: ${error}`);
  }
}
